import { Component, inject, effect, OnInit, Optional } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { DOCUMENT } from '@angular/common';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs/operators';
import { SupabaseService } from './core/supabase/supabase';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: `
    @if (!supabase.isOnline()) {
      <div class="fixed top-0 inset-x-0 z-[9999] bg-red-600 text-white text-center text-xs font-semibold py-1.5 px-3 shadow">
        Sin conexión a internet. Reconectando automáticamente...
      </div>
    }
    <router-outlet></router-outlet>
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

    // Si llega una nueva versión desplegada en producción, activar y recargar
    this.swUpdate.versionUpdates
      .pipe(filter((evt): evt is VersionReadyEvent => evt.type === 'VERSION_READY'))
      .subscribe(async () => {
        await this.swUpdate!.activateUpdate();
        window.location.reload();
      });

    // Si el caché del SW se corrompe (chunks viejos), recargar limpio
    this.swUpdate.unrecoverable.subscribe(() => {
      window.location.reload();
    });

    // Revisar actualizaciones al abrir y cada 10 minutos (clave para PCs siempre abiertas)
    this.swUpdate.checkForUpdate().catch(() => {});
    window.setInterval(() => {
      if (navigator.onLine) {
        this.swUpdate?.checkForUpdate().catch(() => {});
      }
    }, 10 * 60 * 1000);
  }
}