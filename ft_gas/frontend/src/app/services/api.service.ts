import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface Station {
  id: number;
  name: string;
  brand: string;
  address: string;
  city: string;
  district: string;
  postal_code: string;
  latitude: number;
  longitude: number;
  distance_km?: number;
  current_price?: number;
}

export interface Brand {
  id: number;
  name: string;
}

export interface FuelPrice {
  fuel_type_id: number;
  fuel_type: string;
  fuel_code: string;
  price: number;
  date_recorded: string;
}

export interface FuelAverage {
  fuel_type_id: number;
  fuel_type: string;
  avg_price: number;
  station_count: number;
}

export interface StationPricesResponse {
  station: Station;
  prices: FuelPrice[];
}

export interface SyncStatus {
  running: boolean;
  lastResult: { stationsProcessed: number; pricesUpserted: number; pricesSkipped: number } | null;
  lastError: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface RouteStation extends Station {
  min_dist_km: number;
  route_position: number;
  savings_per_fill?: number; // computed on frontend
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = 'http://localhost:3000/api';

  getStations(filters: { district?: string; brand?: string; fuelTypeId?: number } = {}): Observable<Station[]> {
    let params = new HttpParams();
    if (filters.district) params = params.set('district', filters.district);
    if (filters.brand) params = params.set('brand', filters.brand);
    if (filters.fuelTypeId) params = params.set('fuel_type_id', filters.fuelTypeId);
    return this.http.get<Station[]>(`${this.base}/stations`, { params });
  }

  getBrands(): Observable<Brand[]> {
    return this.http.get<Brand[]>(`${this.base}/stations/brands`);
  }

  getNationalAverages(): Observable<FuelAverage[]> {
    return this.http.get<FuelAverage[]>(`${this.base}/stations/averages`);
  }

  getStationsNear(
    lat: number,
    lng: number,
    radius: number,
    opts: { brand?: string; fuelTypeId?: number } = {}
  ): Observable<Station[]> {
    let params = new HttpParams().set('lat', lat).set('lng', lng).set('radius', radius);
    if (opts.brand) params = params.set('brand', opts.brand);
    if (opts.fuelTypeId) params = params.set('fuel_type_id', opts.fuelTypeId);
    return this.http.get<Station[]>(`${this.base}/stations/near`, { params });
  }

  getStationPrices(stationId: number): Observable<StationPricesResponse> {
    return this.http.get<StationPricesResponse>(`${this.base}/stations/${stationId}/prices`);
  }

  startSync(): Observable<{ started: boolean; message: string }> {
    return this.http.post<{ started: boolean; message: string }>(`${this.base}/stations/sync`, {});
  }

  getSyncStatus(): Observable<SyncStatus> {
    return this.http.get<SyncStatus>(`${this.base}/stations/sync/status`);
  }

  getStationsAlongRoute(opts: {
    waypoints: Array<{ lat: number; lng: number }>;
    corridorKm?: number;
    fuelTypeId?: number;
  }): Observable<RouteStation[]> {
    return this.http.post<RouteStation[]>(`${this.base}/stations/along-route`, opts);
  }
}
