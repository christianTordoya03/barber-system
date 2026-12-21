import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SupabaseService } from '../supabase/supabase';

export const authGuard: CanActivateFn = async (_route, state) => {
  const supabase = inject(SupabaseService);
  const router = inject(Router);

  try {
    const { data: { session } } = await supabase.client.auth.getSession();

    if (!session?.user?.email) {
      router.navigate(['/login']);
      return false;
    }

    const cacheKey = `rol_cache_${session.user.email.toLowerCase()}`;
    let rol: string | undefined;

    const { data: empleado, error } = await supabase.client
      .from('empleados')
      .select('rol, activo')
      .eq('email', session.user.email)
      .maybeSingle();

    if (!error) {
      if (empleado && empleado.activo === false) {
        sessionStorage.removeItem(cacheKey);
        await supabase.client.auth.signOut();
        router.navigate(['/login']);
        return false;
      }
      rol = empleado?.rol?.toLowerCase();
      if (rol) {
        sessionStorage.setItem(cacheKey, rol);
      } else {
        sessionStorage.removeItem(cacheKey);
      }
    } else {
      // Microcorte de red al consultar empleados: usamos último rol validado en esta pestaña
      rol = sessionStorage.getItem(cacheKey) || undefined;
    }

    const urlDestino = state.url;

    if (urlDestino.includes('/admin') && rol !== 'admin' && rol !== 'recepcion') {
      router.navigate(['/login']);
      return false;
    }

    if (urlDestino.includes('/barbero') && rol !== 'barbero') {
      router.navigate(['/login']);
      return false;
    }

    return true;
  } catch {
    router.navigate(['/login']);
    return false;
  }
};