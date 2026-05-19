import {
  Component,
  AfterViewInit,
  OnInit,
  OnDestroy,
  ElementRef,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { ApiService, RouteStation, FuelAverage } from '../../services/api.service';

const BRAND_COLORS: Record<string, string> = {
  galp: '#e8172c',
  bp: '#178a40',
  repsol: '#ff6b35',
  shell: '#e4141c',
  cepsa: '#e9902a',
  prio: '#ff5f00',
  'intermarché': '#cf1020',
  total: '#c8102e',
  esso: '#e32526',
  agip: '#e30613',
};

const POSTAL_CODE_RE = /^\d{4}-?\d{3}$/;

@Component({
  selector: 'app-travel',
  imports: [],
  templateUrl: './travel.html',
  styleUrl: './travel.scss',
})
export class TravelComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('mapEl') mapEl!: ElementRef<HTMLDivElement>;

  private api = inject(ApiService);
  private map!: L.Map;
  private routeLayer: L.GeoJSON | null = null;
  private markerLayer = L.layerGroup();
  private markerMap = new Map<number, L.Marker>();

  fromQuery = signal('');
  toQuery = signal('');

  planning = signal(false);
  planError = signal('');

  fuelTypes = signal<FuelAverage[]>([]);
  nationalAverages = signal<Map<number, number>>(new Map());
  selectedFuelTypeId = signal<number | null>(null);
  tankLiters = signal(50);
  corridorKm = signal(10);

  stations = signal<RouteStation[]>([]);
  routeDistanceKm = signal<number | null>(null);
  bestStation = signal<RouteStation | null>(null);
  bestSavings = signal<number | null>(null);
  selectedStation = signal<RouteStation | null>(null);

  ngOnInit() {
    this.api.getNationalAverages().subscribe({
      next: avgs => {
        this.fuelTypes.set(avgs);
        this.nationalAverages.set(new Map(avgs.map(a => [a.fuel_type_id, a.avg_price])));
      },
    });
  }

  ngAfterViewInit() {
    this.map = L.map(this.mapEl.nativeElement, { zoomControl: false }).setView([39.5, -8.0], 7);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(this.map);
    L.control.zoom({ position: 'bottomright' }).addTo(this.map);
    this.markerLayer.addTo(this.map);
  }

  ngOnDestroy() {
    this.map?.remove();
  }

  onFuelTypeChange(value: string) {
    this.selectedFuelTypeId.set(value ? +value : null);
  }

  onTankChange(value: string) {
    const v = parseInt(value, 10);
    if (v > 0 && v <= 200) this.tankLiters.set(v);
  }

  async planRoute() {
    if (!this.fromQuery().trim() || !this.toQuery().trim()) {
      this.planError.set('Please enter both a start and an end location.');
      return;
    }

    this.planning.set(true);
    this.planError.set('');
    this.stations.set([]);
    this.routeDistanceKm.set(null);
    this.bestStation.set(null);
    this.bestSavings.set(null);
    this.selectedStation.set(null);

    try {
      const [from, to] = await Promise.all([
        this.geocode(this.fromQuery().trim()),
        this.geocode(this.toQuery().trim()),
      ]);

      if (!from) { this.planError.set('Start location not found.'); this.planning.set(false); return; }
      if (!to)   { this.planError.set('End location not found.');   this.planning.set(false); return; }

      const osrmResp = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`
      );
      const osrmData = await osrmResp.json();

      if (!osrmData.routes?.length) {
        this.planError.set('Could not find a driving route between these locations.');
        this.planning.set(false);
        return;
      }

      const route = osrmData.routes[0];
      this.routeDistanceKm.set(Math.round(route.distance / 1000));

      // Draw route polyline
      if (this.routeLayer) this.map.removeLayer(this.routeLayer);
      this.routeLayer = L.geoJSON(route.geometry, {
        style: { color: '#1a6bb5', weight: 4, opacity: 0.8 },
      }).addTo(this.map);

      // Start / end markers
      this.markerLayer.clearLayers();
      this.markerMap.clear();
      this.markerLayer.addLayer(
        L.circleMarker([from.lat, from.lng], {
          radius: 9, color: '#1a1a2e', fillColor: '#40c057', fillOpacity: 1, weight: 2,
        }).bindTooltip('Start')
      );
      this.markerLayer.addLayer(
        L.circleMarker([to.lat, to.lng], {
          radius: 9, color: '#1a1a2e', fillColor: '#e63946', fillOpacity: 1, weight: 2,
        }).bindTooltip('End')
      );

      this.map.fitBounds(this.routeLayer.getBounds(), { padding: [50, 50] });

      // Sample polyline — cap at 400 waypoints to keep payload small
      const coords: [number, number][] = route.geometry.coordinates;
      const step = Math.max(1, Math.floor(coords.length / 400));
      const waypoints = coords
        .filter((_, i) => i % step === 0 || i === coords.length - 1)
        .map(([lng, lat]) => ({ lat, lng }));

      this.api.getStationsAlongRoute({
        waypoints,
        corridorKm: this.corridorKm(),
        fuelTypeId: this.selectedFuelTypeId() ?? undefined,
      }).subscribe({
        next: stations => {
          const fuelId = this.selectedFuelTypeId();
          const avg = fuelId ? this.nationalAverages().get(fuelId) : undefined;
          const tank = this.tankLiters();

          let cheapest: RouteStation | null = null;
          for (const s of stations) {
            if (avg != null && s.current_price != null) {
              s.savings_per_fill = parseFloat(Math.max(0, (avg - s.current_price) * tank).toFixed(2));
              if (!cheapest || s.current_price < cheapest.current_price!) cheapest = s;
            }
          }

          this.stations.set(stations);
          this.placeStationMarkers(stations);

          if (avg != null && cheapest?.current_price != null) {
            this.bestStation.set(cheapest);
            this.bestSavings.set(parseFloat(Math.max(0, (avg - cheapest.current_price) * tank).toFixed(2)));
          }

          this.planning.set(false);
        },
        error: () => {
          this.planError.set('Failed to load stations along route.');
          this.planning.set(false);
        },
      });
    } catch {
      this.planError.set('Route planning failed. Check your connection.');
      this.planning.set(false);
    }
  }

  selectStation(s: RouteStation) {
    this.selectedStation.set(s);
    this.map.setView([s.latitude, s.longitude], 14);
    this.markerMap.get(s.id)?.openPopup();
  }

  private async geocode(q: string): Promise<{ lat: number; lng: number } | null> {
    const geocodeQ = POSTAL_CODE_RE.test(q) ? `${q}, Portugal` : q;
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(geocodeQ)}&countrycodes=pt&limit=1`,
      { headers: { 'Accept-Language': 'pt-PT' } }
    );
    const results: Array<{ lat: string; lon: string }> = await resp.json();
    return results.length ? { lat: parseFloat(results[0].lat), lng: parseFloat(results[0].lon) } : null;
  }

  private placeStationMarkers(stations: RouteStation[]) {
    for (const s of stations) {
      if (s.latitude == null || s.longitude == null) continue;
      const priceStr = s.current_price != null ? ` · ${this.formatPrice(s.current_price)}` : '';
      const marker = L.marker([s.latitude, s.longitude], { icon: this.makeIcon(s.brand) });
      marker.bindPopup(`<strong>${s.brand}</strong><br>${s.name}<br>${s.city}${priceStr}`);
      marker.on('click', () => this.selectedStation.set(s));
      this.markerLayer.addLayer(marker);
      this.markerMap.set(s.id, marker);
    }
  }

  private makeIcon(brand: string): L.DivIcon {
    const key = (brand ?? '').toLowerCase().trim();
    const color = BRAND_COLORS[key] ?? '#444';
    const label = brand ? brand[0].toUpperCase() : '⛽';
    return L.divIcon({
      className: 'station-div-icon',
      html: `<span style="background:${color}">${label}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }

  formatPrice(price: number): string {
    return `€${Number(price).toFixed(3)}`;
  }

  mapsUrl(s: RouteStation): string {
    return `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`;
  }

  activeFuelName(): string {
    const id = this.selectedFuelTypeId();
    return id ? (this.fuelTypes().find(f => f.fuel_type_id === id)?.fuel_type ?? '') : '';
  }
}
