const DGEGApiService = require('./dgegAPI');
const db = require('../database/config/database');

function parseEuroPrice(value) {
    if (!value || typeof value !== 'string') return null;

    const normalized = value
        .replace('€', '')
        .replace(/\s+/g, '')
        .replace(',', '.');

    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : null;
}

function parseDate(value) {
    if (!value || typeof value !== 'string') return null;

    const datePart = value.slice(0, 10);
    const isIsoDate = /^\d{4}-\d{2}-\d{2}$/.test(datePart);
    return isIsoDate ? datePart : null;
}

async function syncReferenceData() {
    const brands = await DGEGApiService.getBrands();
    const fuelTypes = await DGEGApiService.getFuelTypes();
    const districts = await DGEGApiService.getDistricts();
    //const municipios = await DGEGApiService.getMunicipios();
    const stationTypes = await DGEGApiService.getStationTypes();

    // Update local database
    for (const brand of brands) {
        await db.query(
            'INSERT INTO brands (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
            [brand.Id, brand.Descritivo]
        );
    }

    for (const fuelType of fuelTypes) {
        await db.query(
            'INSERT INTO fuel_types (id, name, code, unit) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), unit = VALUES(unit)',
            [fuelType.Id, fuelType.Descritivo, String(fuelType.Id), fuelType.UnidadeMedida]
        );
    }

    for (const district of districts) {
        await db.query(
            'INSERT INTO districts (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
            [district.Id, district.Descritivo]
        );
    }

    /*sfor (const municipio of municipios) {
        await db.query(
            'INSERT INTO municipalities (id, name, district_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), district_id = VALUES(district_id)',
            [municipio.Id, municipio.Descritivo, municipio.IdDistrito]
        );
    }*/

    for (const stationType of stationTypes) {
        await db.query(
            'INSERT INTO station_types (id, name) VALUES (?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name)',
            [stationType.Id, stationType.Descritivo]
        );
    }

}

async function syncStationsAndPrices() {
    const [fuelRows] = await db.query('SELECT id, name FROM fuel_types');
    const fuelTypeByName = new Map(
        fuelRows.map((row) => [String(row.name).toLowerCase(), row.id])
    );

    let processedStations = 0;
    let upsertedPrices = 0;
    let skippedPrices = 0;
    let page = 1;
    const pageSize = 50;

    while (true) {
        const records = await DGEGApiService.getStationsWithPricesPage(page);
        if (!records || records.length === 0) break;

        // Bulk insert stations (one query per page)
        const stationValues = records.map(r => [
            r.Id,
            r.Nome,
            r.Marca || 'N/A',
            r.Morada || 'N/A',
            r.Localidade || 'N/A',
            r.Distrito || 'N/A',
            r.CodPostal || null,
            r.Latitude || null,
            r.Longitude || null,
            null,
            null
        ]);
        const stationPlaceholders = stationValues.map(() => '(?,?,?,?,?,?,?,?,?,?,?)').join(',');
        await db.query(
            `INSERT INTO gas_stations
                (id, name, brand, address, city, district, postal_code, latitude, longitude, phone, services)
             VALUES ${stationPlaceholders}
             ON DUPLICATE KEY UPDATE
                name = VALUES(name), brand = VALUES(brand), address = VALUES(address),
                city = VALUES(city), district = VALUES(district),
                postal_code = VALUES(postal_code),
                latitude = VALUES(latitude), longitude = VALUES(longitude)`,
            stationValues.flat()
        );
        processedStations += records.length;

        // Bulk insert prices for records that have valid data
        const priceValues = [];
        for (const record of records) {
            const fuelTypeName = String(record.Combustivel || '').toLowerCase();
            const fuelTypeId = fuelTypeByName.get(fuelTypeName);
            const price = parseEuroPrice(record.Preco);
            const dateRecorded = parseDate(record.DataAtualizacao);

            if (!fuelTypeId || price === null || !dateRecorded) {
                skippedPrices += 1;
                continue;
            }
            priceValues.push([record.Id, fuelTypeId, price, dateRecorded]);
        }

        if (priceValues.length > 0) {
            const pricePlaceholders = priceValues.map(() => '(?,?,?,?)').join(',');
            await db.query(
                `INSERT INTO fuel_prices (station_id, fuel_type_id, price, date_recorded)
                 VALUES ${pricePlaceholders}
                 ON DUPLICATE KEY UPDATE price = VALUES(price)`,
                priceValues.flat()
            );
            upsertedPrices += priceValues.length;
        }

        if (records.length < pageSize) break;
        page += 1;
    }

    return {
        stationsProcessed: processedStations,
        pricesUpserted: upsertedPrices,
        pricesSkipped: skippedPrices
    };
}

async function computeAndStoreAverages() {
    await db.query(
        `INSERT INTO fuel_price_averages (fuel_type_id, fuel_type, avg_price, station_count)
         SELECT ft.id, ft.name,
                ROUND(AVG(fp.price), 3),
                COUNT(DISTINCT fp.station_id)
         FROM fuel_prices fp
         INNER JOIN fuel_types ft ON ft.id = fp.fuel_type_id
         WHERE fp.date_recorded = (SELECT MAX(date_recorded) FROM fuel_prices)
         GROUP BY ft.id, ft.name
         ON DUPLICATE KEY UPDATE
             fuel_type = VALUES(fuel_type),
             avg_price = VALUES(avg_price),
             station_count = VALUES(station_count),
             computed_at = CURRENT_TIMESTAMP`
    );
}

async function syncAllData() {
    await syncReferenceData();
    const stationAndPriceResult = await syncStationsAndPrices();
    await computeAndStoreAverages();
    return stationAndPriceResult;
}

module.exports = { syncReferenceData, syncStationsAndPrices, syncAllData, computeAndStoreAverages };