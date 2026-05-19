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
import { ApiService, Station, FuelPrice, FuelAverage } from '../../services/api.service';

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
  selector: 'app-map',
  imports: [FormsModule],
  templateUrl: './map.html',
  styleUrl: './map.scss',
})
export class MapComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('mapEl') mapEl!: ElementRef<HTMLDivElement>;

  private api = inject(ApiService);
  private map!: L.Map;
  private layers: L.Layer[] = [];
  private markerLayer: L.LayerGroup = L.layerGroup();
  private readonly HIDE_ZOOM = 11;
  private lastLat: number | null = null;
  private lastLng: number | null = null;
  private allStations = signal<Station[]>([]);

  searchQuery = '';
  radius = signal(10);
  searching = signal(false);
  searchError = signal('');
  stationsFound = signal(-1);

  // Filters
  brands = signal<string[]>([]);
  selectedBrand = signal('');
  fuelTypes = signal<FuelAverage[]>([]);
  selectedFuelTypeId = signal<number | null>(null);
  cheapest25 = signal(false);

  // Which quick-filter pill is active (GPL / electric) — independent of the fuel type dropdown
  quickFuelActive = signal<number | null>(null);

  // Quick-filter shortcuts (derived from loaded fuel types)
  private readonly GPL_NAMES = ['gpl', 'g.p.l'];
  private readonly ELEC_NAMES = ['elétric', 'eletric', 'electric'];
  readonly gplTypeId = computed(() =>
    this.fuelTypes().find(f => this.GPL_NAMES.some(n => f.fuel_type.toLowerCase().includes(n)))?.fuel_type_id ?? null
  );
  readonly electricTypeId = computed(() =>
    this.fuelTypes().find(f => this.ELEC_NAMES.some(n => f.fuel_type.toLowerCase().includes(n)))?.fuel_type_id ?? null
  );
  // What gets sent to the backend: quick pill takes priority; dropdown used for cheapest feature
  readonly effectiveFuelTypeId = computed(() => this.selectedFuelTypeId() ?? this.quickFuelActive());
  readonly activeFuelName = computed(() => {
    const id = this.selectedFuelTypeId();
    return id ? (this.fuelTypes().find(f => f.fuel_type_id === id)?.fuel_type ?? '') : '';
  });

  // National averages: fuel_type_id -> avg_price
  nationalAverages = signal<Map<number, number>>(new Map());

  // Panel
  selectedStation = signal<Station | null>(null);
  selectedPrices = signal<FuelPrice[]>([]);
  panelOpen = signal(false);
  loadingPrices = signal(false);

  ngOnInit() {
    this.api.getNationalAverages().subscribe({
      next: avgs => {
        this.fuelTypes.set(avgs);
        this.nationalAverages.set(new Map(avgs.map(a => [a.fuel_type_id, a.avg_price])));
      },
    });
    this.api.getBrands().subscribe({
      next: brands => this.brands.set(brands.map(b => b.name).sort()),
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
    this.map.on('zoomend', () => {
      const zoom = this.map.getZoom();
      if (zoom < this.HIDE_ZOOM) {
        this.markerLayer.remove();
      } else {
        this.markerLayer.addTo(this.map);
      }
    });
  }

  ngOnDestroy() {
    this.map?.remove();
  }

  onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') this.searchAddress();
  }

  searchAddress() {
    const q = this.searchQuery.trim();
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
          this.searchError.set('Address not found. Try a city name or postal code.');
          return;
        }
        this.loadNearby(parseFloat(results[0].lat), parseFloat(results[0].lon));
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
        this.loadNearby(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        this.searching.set(false);
        this.searchError.set('Location access denied.');
      }
    );
  }

  onRadiusChange(value: string) {
    this.radius.set(parseInt(value, 10));
  }

  onBrandChange(value: string) {
    this.selectedBrand.set(value);
    this.reapplyFilters();
  }

  onCheapestSelectChange(value: string) {
    this.quickFuelActive.set(null); // deselect any pill
    if (value) {
      this.selectedFuelTypeId.set(+value);
      this.cheapest25.set(true);
    } else {
      this.selectedFuelTypeId.set(null);
      this.cheapest25.set(false);
    }
    this.refetchAndRender();
  }

  onQuickFuel(id: number) {
    const next = this.quickFuelActive() === id ? null : id;
    this.quickFuelActive.set(next);
    this.selectedFuelTypeId.set(null); // deselect dropdown
    this.cheapest25.set(false);
    this.refetchAndRender();
  }

  loadNearby(lat: number, lng: number) {
    this.lastLat = lat;
    this.lastLng = lng;
    this.clearLayers();
    const r = this.radius();
    this.map.setView([lat, lng], this.zoomForRadius(r));

    const radiusCircle = L.circle([lat, lng], {
      radius: r * 1000,
      color: '#e63946',
      fillColor: '#e63946',
      fillOpacity: 0.07,
      weight: 1.5,
      dashArray: '5 5',
    }).addTo(this.map);
    this.layers.push(radiusCircle);

    const center = L.circleMarker([lat, lng], {
      radius: 8,
      color: '#1a1a2e',
      fillColor: '#e63946',
      fillOpacity: 1,
      weight: 2,
    }).addTo(this.map);
    this.layers.push(center);

    this.fetchStations(lat, lng);
  }

  private refetchAndRender() {
    if (this.lastLat == null || this.lastLng == null) return;
    this.fetchStations(this.lastLat, this.lastLng);
  }

  private fetchStations(lat: number, lng: number) {
    this.searchError.set('');
    const r = this.radius();
    const fuelTypeId = this.effectiveFuelTypeId() ?? undefined;
    this.api.getStationsNear(lat, lng, r, { fuelTypeId }).subscribe({
      next: stations => {
        this.allStations.set(stations);
        this.reapplyFilters();
      },
      error: () => this.searchError.set('Failed to load stations from server.'),
    });
  }

  private reapplyFilters() {
    let stations = this.allStations();
    const brand = this.selectedBrand();
    if (brand) stations = stations.filter(s => s.brand === brand);
    if (this.cheapest25() && this.selectedFuelTypeId()) {
      const withPrice = stations.filter(s => s.current_price != null);
      withPrice.sort((a, b) => (a.current_price ?? 0) - (b.current_price ?? 0));
      stations = withPrice.slice(0, Math.max(1, Math.ceil(withPrice.length * 0.25)));
    }
    this.stationsFound.set(stations.length);
    this.placeMarkers(stations);
  }

  private placeMarkers(stations: Station[]) {
    this.markerLayer.clearLayers();
    for (const s of stations) {
      if (s.latitude == null || s.longitude == null) continue;
      const marker = L.marker([s.latitude, s.longitude], { icon: this.makeIcon(s.brand) });
      marker.on('click', () => this.openPanel(s));
      this.markerLayer.addLayer(marker);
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

  private clearLayers() {
    this.layers.forEach(l => this.map.removeLayer(l));
    this.layers = [];
    this.markerLayer.clearLayers();
    this.stationsFound.set(-1);
  }

  openPanel(station: Station) {
    this.selectedStation.set(station);
    this.selectedPrices.set([]);
    this.panelOpen.set(true);
    this.loadingPrices.set(true);
    history.replaceState({}, '', `?station=${station.id}`);

    this.api.getStationPrices(station.id).subscribe({
      next: data => {
        this.selectedPrices.set(data.prices);
        this.loadingPrices.set(false);
      },
      error: () => this.loadingPrices.set(false),
    });
  }

  closePanel() {
    this.panelOpen.set(false);
    history.replaceState({}, '', '/');
  }

  priceDiff(price: number, fuelTypeId: number): number | null {
    const avg = this.nationalAverages().get(fuelTypeId);
    if (!avg) return null;
    return Math.round((price - avg) / avg * 100);
  }

  priceDiffLabel(diff: number): string {
    if (diff === 0) return '≈ avg*';
    const abs = Math.abs(diff);
    return diff < 0 ? `${abs}% cheaper*` : `${abs}% pricier*`;
  }

  mapsUrl(s: Station): string {
    return `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`;
  }

  formatPrice(price: number): string {
    return `€${Number(price).toFixed(3)}`;
  }

  formatDate(date: string): string {
    return new Date(date).toLocaleDateString('pt-PT');
  }

  private zoomForRadius(km: number): number {
    if (km <= 3) return 14;
    if (km <= 7) return 13;
    if (km <= 15) return 12;
    if (km <= 30) return 11;
    if (km <= 50) return 10;
    return 9;
  }
}
