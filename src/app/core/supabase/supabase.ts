import { Injectable, signal } from '@angular/core';
import { createClient, SupabaseClient, Session } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

export interface TenantInfo {
  id: string;
  name: string;
  logo_url: string;
  color_tema: string;
  instagram_url?: string;
  facebook_url?: string;
  tiktok_url?: string;
}

const DEFAULT_BARBERSHOP_ID = '7d790667-8d0b-4c1d-835f-3fd39abc20bd';

// Lock en memoria por pestaña: evita colisiones internas y elimina
// NavigatorLockAcquireTimeoutError en Chrome/Edge de escritorio
const lockQueues = new Map<string, Promise<unknown>>();
const safeInMemoryLock = async <R>(
  name: string,
  _acquireTimeout: number,
  fn: () => Promise<R>
): Promise<R> => {
  const prev = lockQueues.get(name) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => (release = resolve));
  const chain = prev.then(() => next);
  lockQueues.set(name, chain);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (lockQueues.get(name) === chain) {
      lockQueues.delete(name);
    }
  }
};

@Injectable({
  providedIn: 'root'
})
export class SupabaseService {
  public client: SupabaseClient;
  private barbershopIdCache: string | null = null;
  private tenantPromise: Promise<TenantInfo | null> | null = null;

  public tenant = signal<TenantInfo | null>(null);
  public isOnline = signal<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  public session = signal<Session | null>(null);

  // Contador reactivo: cada incremento indica a los servicios que deben resincronizar
  public syncTick = signal<number>(0);
  private lastSyncAt = 0;

  constructor() {
    this.client = createClient(environment.supabaseUrl, environment.supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        lock: safeInMemoryLock,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });

    this.initAuthAndConnectivity();
  }

  private initAuthAndConnectivity() {
    if (typeof window === 'undefined') return;

    // 1. Mantener sesión y token de Realtime sincronizados siempre
    this.client.auth.getSession().then(({ data }) => {
      this.session.set(data.session ?? null);
      if (data.session?.access_token) {
        this.client.realtime.setAuth(data.session.access_token);
      }
    });

    this.client.auth.onAuthStateChange((event, session) => {
      this.session.set(session ?? null);

      if (session?.access_token) {
        this.client.realtime.setAuth(session.access_token);
      }

      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        this.barbershopIdCache = null;
        this.solicitarResincronizacion(true);
      } else if (event === 'SIGNED_OUT') {
        this.barbershopIdCache = null;
      }
    });

    // 2. Recuperación inmediata al volver internet
    window.addEventListener('online', () => {
      this.isOnline.set(true);
      this.solicitarResincronizacion(true);
    });

    window.addEventListener('offline', () => {
      this.isOnline.set(false);
    });

    // 3. Al volver a la pestaña o recuperar foco en la PC
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        setTimeout(() => this.solicitarResincronizacion(false), 350);
      }
    });

    window.addEventListener('focus', () => {
      this.solicitarResincronizacion(false);
    });

    // 4. Heartbeat de seguridad para PCs de mostrador que nunca se minimizan (cada 45s)
    window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        this.solicitarResincronizacion(false);
      }
    }, 45_000);
  }

  public solicitarResincronizacion(forzar = false) {
    const ahora = Date.now();
    // Anti-rebote de 3 segundos para evitar tormenta de peticiones simultáneas
    if (!forzar && ahora - this.lastSyncAt < 3000) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    this.lastSyncAt = ahora;
    this.syncTick.update(v => v + 1);
  }

  /** Carga el tenant una sola vez de forma segura y compartida */
  async inicializarTenant(): Promise<TenantInfo | null> {
    if (this.tenant()) return this.tenant();
    if (this.tenantPromise) return this.tenantPromise;

    this.tenantPromise = (async () => {
      try {
        const hostActual = typeof window !== 'undefined' ? window.location.hostname : '';
        let query = this.client
          .from('barbershops')
          .select('id, name, logo_url, color_tema, instagram_url, facebook_url, tiktok_url');

        if (hostActual === 'aureum.localhost') {
          query = query.eq('dominio', hostActual);
        } else {
          query = query.eq('id', DEFAULT_BARBERSHOP_ID);
        }

        const { data, error } = await query.single();
        if (!error && data) {
          this.tenant.set(data as TenantInfo);
          this.barbershopIdCache = data.id;
          return data as TenantInfo;
        }
      } catch (e) {
        console.warn('No se pudo cargar tenant inicial:', e);
      } finally {
        // Permite reintentar más tarde si falló por red
        if (!this.tenant()) this.tenantPromise = null;
      }
      return null;
    })();

    return this.tenantPromise;
  }

  async obtenerBarbershopId(): Promise<string> {
    // 1. Caché en memoria o tenant ya cargado (cero peticiones extra)
    const tenantActual = this.tenant();
    if (tenantActual?.id) {
      this.barbershopIdCache = tenantActual.id;
      return tenantActual.id;
    }
    if (this.barbershopIdCache) {
      return this.barbershopIdCache;
    }

    // 2. Intentar resolver vía tenant compartido antes de ir a auth
    const loadedTenant = await this.inicializarTenant();
    if (loadedTenant?.id) {
      return loadedTenant.id;
    }

    // 3. Fallback vía sesión del empleado
    try {
      const { data } = await this.client.auth.getSession();
      const email = data?.session?.user?.email;
      if (email) {
        const { data: empleado } = await this.client
          .from('empleados')
          .select('barbershop_id')
          .eq('email', email)
          .maybeSingle();

        if (empleado?.barbershop_id) {
          this.barbershopIdCache = empleado.barbershop_id;
          return empleado.barbershop_id;
        }
      }
    } catch (e) {
      console.warn('Error resolviendo barbershop_id desde sesión:', e);
    }

    // 4. Fallback seguro al ID principal (nunca más 00000000-...)
    return DEFAULT_BARBERSHOP_ID;
  }

  /** Rol cacheable con manejo seguro de red */
  async obtenerRolActual(): Promise<string | null> {
    try {
      const { data } = await this.client.auth.getSession();
      const email = data?.session?.user?.email;
      if (!email) return null;

      const { data: empleado, error } = await this.client
        .from('empleados')
        .select('rol, activo')
        .eq('email', email)
        .maybeSingle();

      if (error || !empleado) return null;
      if (empleado.activo === false) return 'inactivo';
      return empleado.rol?.toLowerCase() ?? null;
    } catch {
      return null;
    }
  }
}