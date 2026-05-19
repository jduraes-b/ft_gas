import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService, Station, FuelPrice } from '../../services/api.service';

@Component({
  selector: 'app-station-detail',
  imports: [RouterLink],
  templateUrl: './station-detail.html',
  styleUrl: './station-detail.scss',
})
export class StationDetailComponent implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);

  station = signal<Station | null>(null);
  prices = signal<FuelPrice[]>([]);
  loading = signal(true);
  error = signal<string | null>(null);

  ngOnInit() {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    this.api.getStationPrices(id).subscribe({
      next: (data) => {
        this.station.set(data.station);
        this.prices.set(data.prices);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Failed to load station data.');
        this.loading.set(false);
      },
    });
  }

  formatPrice(price: number): string {
    return `€${Number(price).toFixed(3)}`;
  }

  formatDate(date: string): string {
    return new Date(date).toLocaleDateString('pt-PT');
  }

  mapsUrl(): string {
    const s = this.station();
    if (!s) return '#';
    return `https://www.google.com/maps/search/?api=1&query=${s.latitude},${s.longitude}`;
  }
}
