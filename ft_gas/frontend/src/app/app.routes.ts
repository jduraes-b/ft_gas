import { Routes } from '@angular/router';
import { MapComponent } from './components/map/map';
import { StationListComponent } from './components/station-list/station-list';
import { StationDetailComponent } from './components/station-detail/station-detail';
import { TravelComponent } from './components/travel/travel';
import { FillTankComponent } from './components/fill-tank/fill-tank';

export const routes: Routes = [
  { path: '', component: MapComponent },
  { path: 'travel', component: TravelComponent },
  { path: 'fill', component: FillTankComponent },
  { path: 'list', component: StationListComponent },
  { path: 'stations/:id', component: StationDetailComponent },
  { path: '**', redirectTo: '' },
];
