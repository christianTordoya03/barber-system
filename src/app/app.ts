import { Component, inject, effect, OnInit } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { DOCUMENT } from '@angular/common';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs/operators';
import { SupabaseService } from './core/supabase/supabase';
import { ToastComponent } from './shared/ui/toast/toast';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToastComponent],
  template: `
    @if (!supabase.isOnline()) {
      <div class="fixed top-0 inset-x-0 z-[9999] bg-red-600 text-white text-center text-xs font-semibold py-1.5 px-3 shadow">
        Sin conexión a internet. Reconectando automáticamente...
      </div>
    }
    <router-outlet></router-outlet>
    <app-toast></app-toast>
  `,
})
export class App implements OnInit {
  public supabase = inject(SupabaseService);
  private titleService = inject(Title);
  private document = inject(DOCUMENT);
  private swUpdate = inject(SwUpdate, { optional: true });

  constructor() {
    effect(() => {
      const tenant = this.supabase.tenant();
      if (tenant) {
        this.titleService.setTitle(`${tenant.name}`);
        const favicon = this.document.getElementById('app-favicon') as HTMLLinkElement;
        if (favicon) favicon.href = tenant.logo_url;
        const appleIcon = this.document.getElementById('apple-icon') as HTMLLinkElement;
        if (appleIcon) appleIcon.href = tenant.logo_url;
      }
    });
  }

  async ngOnInit() {
    await this.supabase.inicializarTenant();
    this.configurarActualizacionesPwa();
  }

  private configurarActualizacionesPwa() {
    if (!this.swUpdate?.isEnabled) return;

    this.swUpdate.versionUpdates
      .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
      .subscribe(async () => {
        await this.swUpdate!.activateUpdate();
        window.location.reload();
      });

    this.swUpdate.unrecoverable.subscribe(() => {
      window.location.reload();
    });

    this.swUpdate.checkForUpdate().catch(() => {});
    window.setInterval(() => {
      if (navigator.onLine) {
        this.swUpdate?.checkForUpdate().catch(() => {});
      }
    }, 10 * 60 * 1000);
  }
}