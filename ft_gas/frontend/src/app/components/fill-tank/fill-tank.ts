import {
  Component,
  AfterViewInit,
  OnInit,
  OnDestroy,
  ElementRef,
  ViewChild,
  inject,
  signal,
  computed,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import * as L from 'leaflet';
import { ApiService, Station, FuelAverage } from '../../services/api.service';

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
const LS_TANK = 'ft_gas_tank';
const LS_CONS = 'ft_gas_consumption';

export interface FillResult extends Station {
  liters_to_get_there: number;  // L burned driving to the station
  travel_cost: number;          // €  cost of those liters at that station's price
  fill_cost: number;            // €  cost of filling the full tank at the station
  total_cost: number;           // €  fill_cost + travel_cost
  savings_vs_avg: number;       // €  (avg × tank) - total_cost  (positive = cheaper)
}

@Component({
  selector: 'app-fill-tank',
  imports: [],
  templateUrl: './fill-tank.html',
  styleUrl: './fill-tank.scss',
})
export class FillTankComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('mapEl') mapEl!: ElementRef<HTMLDivElement>;

  private api = inject(ApiService);
  private map!: L.Map;
  private markerLayer = L.layerGroup();
  private radiusCircle: L.Circle | null = null;
  private centerMarker: L.CircleMarker | null = null;
  private currentLat: number | null = null;
  private currentLng: number | null = null;
  private markerMap = new Map<number, L.Marker>();

  searchQuery = signal('');

  fuelTypes = signal<FuelAverage[]>([]);
  nationalAverages = signal<Map<number, number>>(new Map());
  selectedFuelTypeId = signal<number | null>(null);

  // Persisted prefs
  tankLiters = signal<number>(parseInt(localStorage.getItem(LS_TANK) ?? '50', 10));
  consumption = signal<number>(parseFloat(localStorage.getItem(LS_CONS) ?? '7'));

  radius = signal(15);
  searching = signal(false);
  searchError = signal('');

  results = signal<FillResult[]>([]);
  selectedResult = signal<FillResult | null>(null);

  readonly hasFuelType = computed(() => this.selectedFuelTypeId() !== null);
  readonly avgPrice = computed(() => {
    const id = this.selectedFuelTypeId();
    return id != null ? (this.nationalAverages().get(id) ?? null) : null;
  });
  readonly avgFillCost = computed(() => {
    const avg = this.avgPrice();
    return avg != null ? avg * this.tankLiters() : null;
  });
  readonly activeFuelName = computed(() => {
    const id = this.selectedFuelTypeId();
    return id ? (this.fuelTypes().find(f => f.fuel_type_id === id)?.fuel_type ?? '') : '';
  });
  readonly bestResult = computed(() => {
    const r = this.results();
    return r.length ? r[0] : null; // already sorted by total_cost
  });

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

  onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') this.searchLocation();
  }

  onFuelTypeChange(value: string) {
    this.selectedFuelTypeId.set(value ? +value : null);
    this.results.set([]);
    if (this.currentLat != null && this.currentLng != null && value) {
      this.fetchAndCompute(this.currentLat, this.currentLng);
    }
  }

  onTankChange(value: string) {
    const v = Math.max(5, Math.min(200, parseInt(value, 10) || 50));
    this.tankLiters.set(v);
    localStorage.setItem(LS_TANK, String(v));
    this.recompute();
  }

  onConsumptionChange(value: string) {
    const v = Math.max(1, Math.min(30, parseFloat(value) || 7));
    this.consumption.set(v);
    localStorage.setItem(LS_CONS, String(v));
    this.recompute();
  }

  onRadiusChange(value: string) {
    this.radius.set(parseInt(value, 10));
  }

  searchLocation() {
    const q = this.searchQuery().trim();
    if (!q) return;
    this.searching.set(true);
    this.searchError.set('');

    const geocodeQ = POSTAL_CODE_RE.test(q) ? `${q}, Portugal` : q;
    fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(geocodeQ)}&countrycodes=pt&limit=1`,
      { headers: { 'Accept-Language': 'pt-PT' } }
    )
      .then(r => r.json())
      .then((results: Array<{ lat: string; lon: string }>) => {
        if (!results.length) {
          this.searchError.set('Location not found.');
          return;
        }
        this.loadLocation(parseFloat(results[0].lat), parseFloat(results[0].lon));
      })
      .catch(() => this.searchError.set('Search failed. Check your connection.'))
      .finally(() => this.searching.set(false));
  }

  useMyLocation() {
    if (!navigator.geolocation) {
      this.searchError.set('Geolocation not supported by your browser.');
      return;
    }
    this.searching.set(true);
    this.searchError.set('');
    navigator.geolocation.getCurrentPosition(
      pos => {
        this.searching.set(false);
        this.loadLocation(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        this.searching.set(false);
        this.searchError.set('Location access denied.');
      }
    );
  }

  applyRadius() {
    if (this.currentLat != null && this.currentLng != null) {
      this.loadLocation(this.currentLat, this.currentLng);
    }
  }

  selectResult(r: FillResult) {
    this.selectedResult.set(r);
    this.map.setView([r.latitude, r.longitude], 14);
    this.markerMap.get(r.id)?.openPopup();
  }

  mapsUrl(s: FillResult): string {
    return `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`;
  }

  private loadLocation(lat: number, lng: number) {
    this.currentLat = lat;
    this.currentLng = lng;
    this.results.set([]);
    this.selectedResult.set(null);

    const r = this.radius();
    this.map.setView([lat, lng], this.zoomForRadius(r));

    if (this.radiusCircle) this.map.removeLayer(this.radiusCircle);
    if (this.centerMarker) this.map.removeLayer(this.centerMarker);

    this.radiusCircle = L.circle([lat, lng], {
      radius: r * 1000,
      color: '#1a6bb5',
      fillColor: '#1a6bb5',
      fillOpacity: 0.07,
      weight: 1.5,
      dashArray: '5 5',
    }).addTo(this.map);

    this.centerMarker = L.circleMarker([lat, lng], {
      radius: 8,
      color: '#1a1a2e',
      fillColor: '#1a6bb5',
      fillOpacity: 1,
      weight: 2,
    }).addTo(this.map);

    if (this.selectedFuelTypeId() != null) {
      this.fetchAndCompute(lat, lng);
    }
  }

  private fetchAndCompute(lat: number, lng: number) {
    const fuelTypeId = this.selectedFuelTypeId()!;
    this.api.getStationsNear(lat, lng, this.radius(), { fuelTypeId }).subscribe({
      next: stations => {
        this.buildResults(stations);
      },
      error: () => this.searchError.set('Failed to load stations.'),
    });
  }

  private recompute() {
    // No need to re-fetch; recalculate from the raw stations already displayed
    // Re-fetch since current_price may differ if fuel type changed
    if (this.currentLat != null && this.currentLng != null && this.selectedFuelTypeId() != null) {
      this.fetchAndCompute(this.currentLat, this.currentLng);
    }
  }

  private buildResults(stations: Station[]) {
    const tank = this.tankLiters();
    const cons = this.consumption();

    const results: FillResult[] = [];
    for (const s of stations) {
      const price = s.current_price;
      if (price == null || s.distance_km == null) continue;
      const liters_to_get_there = (s.distance_km * cons) / 100;
      const travel_cost = liters_to_get_there * price;
      const fill_cost = price * tank;
      const total_cost = fill_cost + travel_cost;
      const avg = this.avgPrice();
      const savings_vs_avg = avg != null ? (avg * tank) - total_cost : 0;

      results.push({
        ...s,
        liters_to_get_there: Math.round(liters_to_get_there * 100) / 100,
        travel_cost: Math.round(travel_cost * 100) / 100,
        fill_cost: Math.round(fill_cost * 100) / 100,
        total_cost: Math.round(total_cost * 100) / 100,
        savings_vs_avg: Math.round(savings_vs_avg * 100) / 100,
      });
    }

    results.sort((a, b) => a.total_cost - b.total_cost);
    this.results.set(results);
    this.placeMarkers(results);
  }

  private placeMarkers(results: FillResult[]) {
    this.markerLayer.clearLayers();
    this.markerMap.clear();
    for (const s of results) {
      if (s.latitude == null || s.longitude == null) continue;
      const key = (s.brand ?? '').toLowerCase().trim();
      const color = BRAND_COLORS[key] ?? '#444';
      const label = s.brand ? s.brand[0].toUpperCase() : '⛽';
      const icon = L.divIcon({
        className: 'station-div-icon',
        html: `<span style="background:${color}">${label}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      const marker = L.marker([s.latitude, s.longitude], { icon });
      marker.bindPopup(
        `<strong>${s.brand}</strong> · ${this.formatEur(s.total_cost)}<br>` +
        `${s.name}<br>` +
        `Fill: ${this.formatEur(s.fill_cost)} · Drive: ${this.formatEur(s.travel_cost)}`
      );
      marker.on('click', () => this.selectedResult.set(s));
      this.markerLayer.addLayer(marker);
      this.markerMap.set(s.id, marker);
    }
  }

  formatEur(n: number): string {
    return `€${n.toFixed(2)}`;
  }

  formatPrice(n: number): string {
    return `€${n.toFixed(3)}`;
  }

  private zoomForRadius(km: number): number {
    if (km <= 3) return 13;
    if (km <= 7) return 12;
    if (km <= 15) return 11;
    if (km <= 30) return 10;
    return 9;
  }
}
