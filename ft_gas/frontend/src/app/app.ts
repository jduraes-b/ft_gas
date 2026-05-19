import { Component, inject, signal } from '@angular/core';
import { Router, RouterOutlet, RouterLink, RouterLinkActive, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs/operators';
import { ApiService, SyncStatus } from './services/api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private api = inject(ApiService);
  private router = inject(Router);

  syncMessage = signal('');
  syncing = signal(false);
  isMapRoute = signal(true);

  constructor() {
    this.router.events
      .pipe(filter(e => e instanceof NavigationEnd))
      .subscribe((e: NavigationEnd) => {
        this.isMapRoute.set(
          e.urlAfterRedirects === '/' ||
          e.urlAfterRedirects.startsWith('/?') ||
          e.urlAfterRedirects === '/travel' ||
          e.urlAfterRedirects === '/fill'
        );
      });
  }

  startSync() {
    this.syncing.set(true);
    this.syncMessage.set('Starting sync...');
    this.api.startSync().subscribe({
      next: () => {
        this.syncMessage.set('Sync started.');
        this.pollStatus();
      },
      error: () => {
        this.syncing.set(false);
        this.syncMessage.set('Failed to start sync.');
      },
    });
  }

  private pollStatus() {
    let failures = 0;
    const interval = setInterval(() => {
      this.api.getSyncStatus().subscribe({
        next: (status: SyncStatus) => {
          failures = 0;
          if (!status.running) {
            clearInterval(interval);
            this.syncing.set(false);
            if (status.lastResult) {
              const r = status.lastResult;
              this.syncMessage.set(`Done: ${r.stationsProcessed} stations, ${r.pricesUpserted} prices.`);
            } else if (status.lastError) {
              this.syncMessage.set(`Sync error: ${status.lastError}`);
            }
          } else {
            this.syncMessage.set('Syncing...');
          }
        },
        error: () => {
          if (++failures >= 5) {
            clearInterval(interval);
            this.syncing.set(false);
            this.syncMessage.set('Lost connection to backend.');
          }
        },
      });
    }, 3000);
  }
}
