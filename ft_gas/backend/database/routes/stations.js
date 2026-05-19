const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { syncAllData } = require('../../services/syncService');

const syncState = { running: false, lastResult: null, lastError: null, startedAt: null, finishedAt: null };

// Return local data (fast) with periodic API sync
router.get('/brands', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM brands');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Start a background sync and return immediately
router.post('/sync', (req, res) => {
    if (syncState.running) {
        return res.json({ started: false, message: 'Sync already in progress', startedAt: syncState.startedAt });
    }
    syncState.running = true;
    syncState.startedAt = new Date().toISOString();
    syncState.lastResult = null;
    syncState.lastError = null;
    syncState.finishedAt = null;

    syncAllData()
        .then((result) => {
            syncState.lastResult = result;
            syncState.finishedAt = new Date().toISOString();
        })
        .catch((err) => {
            syncState.lastError = err.message;
            syncState.finishedAt = new Date().toISOString();
        })
        .finally(() => {
            syncState.running = false;
        });

    res.json({ started: true, message: 'Sync running in background. Check /api/stations/sync/status for progress.' });
});

// Check sync progress
router.get('/sync/status', (req, res) => {
    res.json(syncState);
});

// National average price per fuel type (pre-computed on sync)
router.get('/averages', async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT fuel_type_id, fuel_type, avg_price, station_count FROM fuel_price_averages ORDER BY fuel_type ASC'
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Stations within a radius (km) of a lat/lng — Haversine formula
// Optional: ?brand= for brand filter, ?fuel_type_id= to include current price inline
router.get('/near', async (req, res) => {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const radius = Math.min(100, Math.max(0.1, parseFloat(req.query.radius) || 10));
    const brand = req.query.brand ? String(req.query.brand) : null;
    const fuelTypeId = req.query.fuel_type_id ? parseInt(req.query.fuel_type_id, 10) : null;

    if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return res.status(400).json({ error: 'Valid lat and lng are required' });
    }
    if (fuelTypeId !== null && (!Number.isInteger(fuelTypeId) || fuelTypeId <= 0)) {
        return res.status(400).json({ error: 'Invalid fuel_type_id' });
    }

    try {
        // Build dynamic parts
        let priceSelect = '';
        let priceJoin = '';
        const joinParams = [];
        if (fuelTypeId) {
            priceSelect = ', fp.price AS current_price';
            priceJoin = `LEFT JOIN (
                SELECT station_id, price
                FROM fuel_prices
                WHERE fuel_type_id = ?
                  AND date_recorded = (SELECT MAX(date_recorded) FROM fuel_prices WHERE fuel_type_id = ?)
            ) fp ON fp.station_id = gs.id`;
            joinParams.push(fuelTypeId, fuelTypeId);
        }

        const brandClause = brand ? 'AND gs.brand = ?' : '';
        const brandParams = brand ? [brand] : [];
        const params = [lat, lng, lat, ...joinParams, ...brandParams, radius];

        const [rows] = await db.query(
            `SELECT gs.id, gs.name, gs.brand, gs.address, gs.city, gs.district,
                    gs.postal_code, gs.latitude, gs.longitude${priceSelect},
                    ROUND(
                        6371 * ACOS(GREATEST(-1, LEAST(1,
                            COS(RADIANS(?)) * COS(RADIANS(gs.latitude)) *
                            COS(RADIANS(gs.longitude) - RADIANS(?)) +
                            SIN(RADIANS(?)) * SIN(RADIANS(gs.latitude))
                        ))), 2
                    ) AS distance_km
             FROM gas_stations gs
             ${priceJoin}
             WHERE gs.latitude IS NOT NULL AND gs.longitude IS NOT NULL ${brandClause}
             HAVING distance_km <= ?
             ORDER BY distance_km ASC
             LIMIT 300`,
            params
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// List stations with optional filters: district, brand, city
router.get('/', async (req, res) => {
    const fuelTypeId = req.query.fuel_type_id ? parseInt(req.query.fuel_type_id, 10) : null;
    if (fuelTypeId !== null && (!Number.isInteger(fuelTypeId) || fuelTypeId <= 0)) {
        return res.status(400).json({ error: 'Invalid fuel_type_id' });
    }
    try {
        const whereClauses = [];
        const params = [];

        if (req.query.district) {
            whereClauses.push('gs.district = ?');
            params.push(req.query.district);
        }

        if (req.query.brand) {
            whereClauses.push('gs.brand = ?');
            params.push(req.query.brand);
        }

        if (req.query.city) {
            whereClauses.push('gs.city = ?');
            params.push(req.query.city);
        }

        let priceSelect = '';
        let priceJoin = '';
        const priceParams = [];
        if (fuelTypeId) {
            priceSelect = ', fp.price AS current_price';
            priceJoin = `LEFT JOIN (
                SELECT station_id, price
                FROM fuel_prices
                WHERE fuel_type_id = ?
                  AND date_recorded = (SELECT MAX(date_recorded) FROM fuel_prices WHERE fuel_type_id = ?)
            ) fp ON fp.station_id = gs.id`;
            priceParams.push(fuelTypeId, fuelTypeId);
        }

        const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

        const [rows] = await db.query(
            `SELECT gs.id, gs.name, gs.brand, gs.address, gs.city, gs.district,
                    gs.postal_code, gs.latitude, gs.longitude${priceSelect}
             FROM gas_stations gs
             ${priceJoin}
             ${whereSql}
             ORDER BY gs.name ASC
             LIMIT 500`,
            [...priceParams, ...params]
        );

        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// List latest recorded prices for a station
router.get('/:id/prices', async (req, res) => {
    try {
        const stationId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(stationId) || stationId <= 0) {
            return res.status(400).json({ error: 'Invalid station id' });
        }

        const [stationRows] = await db.query(
            'SELECT id, name, brand, city, district FROM gas_stations WHERE id = ? LIMIT 1',
            [stationId]
        );

        if (stationRows.length === 0) {
            return res.status(404).json({ error: 'Station not found' });
        }

        const [priceRows] = await db.query(
            `SELECT fp.fuel_type_id, ft.name AS fuel_type, ft.code AS fuel_code, fp.price, fp.date_recorded
             FROM fuel_prices fp
             INNER JOIN fuel_types ft ON ft.id = fp.fuel_type_id
             WHERE fp.station_id = ?
             ORDER BY fp.date_recorded DESC, ft.name ASC`,
            [stationId]
        );

        res.json({
            station: stationRows[0],
            prices: priceRows
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Stations along a route polyline (from OSRM) within corridorKm of the route
router.post('/along-route', async (req, res) => {
    const corridorKm = Math.min(50, Math.max(0.5, parseFloat(req.body.corridorKm) || 5));
    const fuelTypeId = req.body.fuelTypeId ? parseInt(req.body.fuelTypeId, 10) : null;
    const waypoints = req.body.waypoints;

    if (!Array.isArray(waypoints) || waypoints.length < 2) {
        return res.status(400).json({ error: 'waypoints must be an array of at least 2 {lat,lng} objects' });
    }
    if (waypoints.length > 1000) {
        return res.status(400).json({ error: 'Too many waypoints (max 1000)' });
    }
    for (const wp of waypoints) {
        if (typeof wp.lat !== 'number' || typeof wp.lng !== 'number' ||
            !isFinite(wp.lat) || !isFinite(wp.lng) ||
            wp.lat < -90 || wp.lat > 90 || wp.lng < -180 || wp.lng > 180) {
            return res.status(400).json({ error: 'Each waypoint must have valid numeric lat and lng' });
        }
    }
    if (fuelTypeId !== null && (!Number.isInteger(fuelTypeId) || fuelTypeId <= 0)) {
        return res.status(400).json({ error: 'Invalid fuelTypeId' });
    }

    try {
        // Expand a bounding box around the full route + padding
        const lats = waypoints.map(w => w.lat);
        const lngs = waypoints.map(w => w.lng);
        const padDeg = corridorKm / 111;
        const minLat = Math.min(...lats) - padDeg;
        const maxLat = Math.max(...lats) + padDeg;
        const minLng = Math.min(...lngs) - padDeg;
        const maxLng = Math.max(...lngs) + padDeg;

        let priceSelect = '';
        let priceJoin = '';
        const joinParams = [];
        if (fuelTypeId) {
            priceSelect = ', fp.price AS current_price';
            priceJoin = `LEFT JOIN (
                SELECT station_id, price
                FROM fuel_prices
                WHERE fuel_type_id = ?
                  AND date_recorded = (SELECT MAX(date_recorded) FROM fuel_prices WHERE fuel_type_id = ?)
            ) fp ON fp.station_id = gs.id`;
            joinParams.push(fuelTypeId, fuelTypeId);
        }

        const [rows] = await db.query(
            `SELECT gs.id, gs.name, gs.brand, gs.address, gs.city, gs.district,
                    gs.postal_code, gs.latitude, gs.longitude${priceSelect}
             FROM gas_stations gs
             ${priceJoin}
             WHERE gs.latitude BETWEEN ? AND ?
               AND gs.longitude BETWEEN ? AND ?
               AND gs.latitude IS NOT NULL AND gs.longitude IS NOT NULL`,
            [...joinParams, minLat, maxLat, minLng, maxLng]
        );

        // Haversine distance in km
        const haversineKm = (lat1, lng1, lat2, lng2) => {
            const R = 6371;
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLng = (lng2 - lng1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) ** 2
                    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
                    * Math.sin(dLng / 2) ** 2;
            return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        };

        // Min distance from point to a line segment; returns {dist (km), t (0–1 along segment)}
        const pointToSegment = (pLat, pLng, aLat, aLng, bLat, bLng) => {
            const dx = bLng - aLng, dy = bLat - aLat;
            if (dx === 0 && dy === 0) return { dist: haversineKm(pLat, pLng, aLat, aLng), t: 0 };
            const t = Math.max(0, Math.min(1,
                ((pLng - aLng) * dx + (pLat - aLat) * dy) / (dx * dx + dy * dy)
            ));
            return { dist: haversineKm(pLat, pLng, aLat + t * dy, aLng + t * dx), t };
        };

        const result = [];
        for (const s of rows) {
            let minDist = Infinity, bestSegIdx = 0, bestT = 0;
            for (let i = 0; i < waypoints.length - 1; i++) {
                const { dist, t } = pointToSegment(
                    s.latitude, s.longitude,
                    waypoints[i].lat, waypoints[i].lng,
                    waypoints[i + 1].lat, waypoints[i + 1].lng
                );
                if (dist < minDist) { minDist = dist; bestSegIdx = i; bestT = t; }
            }
            if (minDist <= corridorKm) {
                result.push({
                    id: s.id, name: s.name, brand: s.brand, address: s.address,
                    city: s.city, district: s.district, postal_code: s.postal_code,
                    latitude: s.latitude, longitude: s.longitude,
                    current_price: fuelTypeId ? (s.current_price ?? null) : null,
                    min_dist_km: Math.round(minDist * 100) / 100,
                    route_position: (bestSegIdx + bestT) / (waypoints.length - 1),
                });
            }
        }

        result.sort((a, b) => a.route_position - b.route_position);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;