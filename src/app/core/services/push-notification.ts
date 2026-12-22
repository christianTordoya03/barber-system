import { Injectable, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';
import { SupabaseService } from '../supabase/supabase';
import { ToastService } from './toast';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class PushNotificationService {
  private swPush = inject(SwPush, { optional: true });
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);

  isSupported = signal<boolean>(false);
  isSubscribed = signal<boolean>(false);
  isLoading = signal<boolean>(false);
  necesitaInstalarIOS = signal<boolean>(false);
  permisoDenegado = signal<boolean>(false);

  constructor() {
    this.evaluarSoporte();
  }

  private evaluarSoporte() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;

    const ua = navigator.userAgent || '';
    const esIOS = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
    const esStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as any).standalone === true;

    this.necesitaInstalarIOS.set(esIOS && !esStandalone);

    const soportaWebPush =
      'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
    this.isSupported.set(soportaWebPush);

    if ('Notification' in window) {
      this.permisoDenegado.set(Notification.permission === 'denied');
    }
  }

  // Se ejecuta al entrar al panel: si ya otorgó permiso antes, mantiene/renueva la suscripción sola
  async sincronizarEstado() {
    this.evaluarSoporte();
    if (!this.swPush?.isEnabled) return;

    try {
      let sub = await firstValueFrom(this.swPush.subscription);

      // Si ya tenía permiso concedido pero faltaba la suscripción (ej. tras re-login), se auto-suscribe en silencio
      if (
        !sub &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        environment.vapidPublicKey
      ) {
        sub = await this.swPush.requestSubscription({
          serverPublicKey: environment.vapidPublicKey,
        });
      }

      if (sub) {
        const ok = await this.guardarSuscripcionEnBD(sub);
        this.isSubscribed.set(ok);
      } else {
        this.isSubscribed.set(false);
      }
    } catch (e) {
      console.warn('No se pudo sincronizar la suscripción push:', e);
    }
  }

  async activarNotificaciones() {
    if (this.isLoading()) return;
    this.evaluarSoporte();

    if (this.necesitaInstalarIOS()) {
      this.toast.show(
        'En iPhone, primero toca Compartir → "Agregar a inicio" y abre la app instalada.',
        'warning',
        7000
      );
      return;
    }

    if (!this.isSupported()) {
      this.toast.show('Este navegador no soporta notificaciones push.', 'error');
      return;
    }

    if (!this.swPush?.isEnabled) {
      this.toast.show(
        'Las alertas push solo funcionan en la versión desplegada (HTTPS / PWA).',
        'warning',
        5500
      );
      return;
    }

    if (!environment.vapidPublicKey) {
      this.toast.show('Falta configurar vapidPublicKey en el sistema.', 'error');
      return;
    }

    this.isLoading.set(true);

    try {
      const sub = await this.swPush.requestSubscription({
        serverPublicKey: environment.vapidPublicKey,
      });

      const ok = await this.guardarSuscripcionEnBD(sub);
      if (ok) {
        this.isSubscribed.set(true);
        this.permisoDenegado.set(false);
        this.toast.show('Alertas activadas correctamente en este dispositivo', 'success');
      } else {
        this.toast.show('No se pudo registrar el dispositivo en la nube.', 'error');
      }
    } catch (error: any) {
      console.error('Error activando push:', error);
      if ('Notification' in window && Notification.permission === 'denied') {
        this.permisoDenegado.set(true);
        this.toast.show(
          'Permiso bloqueado. Habilita las notificaciones en la configuración del navegador.',
          'error',
          6500
        );
      } else {
        this.toast.show('No se pudieron activar las alertas. Intenta de nuevo.', 'error');
      }
    } finally {
      this.isLoading.set(false);
    }
  }

  // Uso interno al cerrar sesión para desvincular este equipo antes de cambiar de usuario
  async limpiarAlCerrarSesion() {
    if (!this.swPush?.isEnabled) {
      this.isSubscribed.set(false);
      return;
    }

    try {
      const sub = await firstValueFrom(this.swPush.subscription);
      const endpoint = sub?.endpoint;

      if (endpoint) {
        await this.supabase.client
          .from('push_subscriptions')
          .delete()
          .eq('endpoint', endpoint);
      }

      if (sub) {
        await this.swPush.unsubscribe().catch(() => {});
      }
    } catch (e) {
      console.warn('No se pudo limpiar suscripción al salir:', e);
    } finally {
      this.isSubscribed.set(false);
    }
  }

  private async guardarSuscripcionEnBD(sub: PushSubscription): Promise<boolean> {
    try {
      const json = sub.toJSON();
      const endpoint = sub.endpoint;
      const p256dh = json.keys?.['p256dh'];
      const auth = json.keys?.['auth'];

      if (!endpoint || !p256dh || !auth) return false;

      const {
        data: { session },
      } = await this.supabase.client.auth.getSession();
      const email = session?.user?.email?.trim().toLowerCase();
      if (!session?.user?.id || !email) return false;

      const bsId = await this.supabase.obtenerBarbershopId();
      const { data: emp, error: empError } = await this.supabase.client
        .from('empleados')
        .select('id, rol')
        .ilike('email', email)
        .maybeSingle();

      if (empError || !emp?.id) return false;

      const { error } = await this.supabase.client.from('push_subscriptions').upsert(
        {
          barbershop_id: bsId,
          empleado_id: emp.id,
          user_id: session.user.id,
          rol: (emp.rol || 'barbero').toLowerCase(),
          endpoint,
          p256dh,
          auth,
          user_agent: navigator.userAgent?.slice(0, 250) || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'endpoint' }
      );

      if (error) {
        console.error('Error guardando push_subscriptions:', error);
        return false;
      }

      return true;
    } catch (e) {
      console.error('Excepción guardando suscripción push:', e);
      return false;
    }
  }
}