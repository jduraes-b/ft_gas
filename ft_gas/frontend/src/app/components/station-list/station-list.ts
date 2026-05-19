import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService, Station, Brand, FuelAverage } from '../../services/api.service';

@Component({
  selector: 'app-station-list',
  imports: [RouterLink],
  templateUrl: './station-list.html',
  styleUrl: './station-list.scss',
})
export class StationListComponent implements OnInit {
  private api = inject(ApiService);

  stations = signal<Station[]>([]);
  brands = signal<Brand[]>([]);
  fuelTypes = signal<FuelAverage[]>([]);
  loading = signal(true);
  error = signal<string | null>(null);

  selectedDistrict = signal('');
  selectedBrand = signal('');
  selectedFuelTypeId = signal<number | null>(null);

  districts = computed(() => {
    const all = this.stations().map(s => s.district).filter(Boolean);
    return [...new Set(all)].sort();
  });

  filteredStations = computed(() => {
    let list = this.stations();
    const dist = this.selectedDistrict();
    const brand = this.selectedBrand();
    if (dist) list = list.filter(s => s.district === dist);
    if (brand) list = list.filter(s => s.brand === brand);
    return list;
  });

  cheapestId = computed((): number | null => {
    if (!this.selectedFuelTypeId()) return null;
    const withPrice = this.filteredStations().filter(s => s.current_price != null);
    return withPrice.length
      ? withPrice.reduce((a, b) => a.current_price! < b.current_price! ? a : b).id
      : null;
  });

  worstId = computed((): number | null => {
    if (!this.selectedFuelTypeId()) return null;
    const withPrice = this.filteredStations().filter(s => s.current_price != null);
    return withPrice.length
      ? withPrice.reduce((a, b) => a.current_price! > b.current_price! ? a : b).id
      : null;
  });

  ngOnInit() {
    this.loadStations();
    this.api.getNationalAverages().subscribe({ next: d => this.fuelTypes.set(d) });
  }

  loadStations() {
    this.loading.set(true);
    this.error.set(null);
    const fuelTypeId = this.selectedFuelTypeId();
    this.api.getStations(fuelTypeId ? { fuelTypeId } : {}).subscribe({
      next: (data) => {
        this.stations.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Failed to load stations. Is the backend running?');
        this.loading.set(false);
      },
    });
    this.api.getBrands().subscribe({
      next: (data) => this.brands.set(data),
    });
  }

  onDistrictChange(value: string) { this.selectedDistrict.set(value); }
  onBrandChange(value: string) { this.selectedBrand.set(value); }

  onFuelTypeChange(value: string) {
    this.selectedFuelTypeId.set(value ? +value : null);
    this.loadStations();
  }

  clearFilters() {
    this.selectedDistrict.set('');
    this.selectedBrand.set('');
  }

  formatPrice(n: number): string {
    return `€${n.toFixed(3)}`;
  }
}
