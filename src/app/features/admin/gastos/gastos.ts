import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, FormsModule, Validators } from '@angular/forms';
import { GastosService } from '../../../core/services/gastos';
import { StaffService } from '../../../core/services/staff';
import { ToastService } from '../../../core/services/toast';
import { ComisionesService } from '../../../core/services/comisiones';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { Gasto, Comision } from '../../../core/models/marina';

@Component({
  selector: 'app-gastos',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, ModalConfirmComponent],
  templateUrl: './gastos.html',
})
export class GastosComponent {
  private fb = inject(FormBuilder);
  private gastosService = inject(GastosService);
  private staffService = inject(StaffService);
  private toastService = inject(ToastService);
  private comisionesService = inject(ComisionesService);

  gastos = this.gastosService.gastos;
  comisiones = this.comisionesService.comisiones;
  empleadosActivos = computed(() => this.staffService.empleados().filter(e => e.activo));

  private procesandoGasto = false;
  private procesandoComision = false;

  // --- FILTRO Y PAGINACIÓN ---
  filtroBarberoId = signal<string>('todos');
  itemsPorPagina = signal<number>(10);

  paginaActualGastos = signal<number>(1);
  paginaActualComisiones = signal<number>(1);

  gastosFiltrados = computed(() => {
    const base =
      this.filtroBarberoId() === 'todos'
        ? [...this.gastos()]
        : this.gastos().filter(g => String(g.empleado_id) === this.filtroBarberoId());
    return base.sort((a, b) => (b.id || 0) - (a.id || 0));
  });

  totalPaginasGastos = computed(
    () => Math.ceil(this.gastosFiltrados().length / this.itemsPorPagina()) || 1
  );

  gastosPaginados = computed(() => {
    const inicio = (this.paginaActualGastos() - 1) * this.itemsPorPagina();
    return this.gastosFiltrados().slice(inicio, inicio + this.itemsPorPagina());
  });

  comisionesFiltradas = computed(() => {
    const base =
      this.filtroBarberoId() === 'todos'
        ? [...this.comisiones()]
        : this.comisiones().filter(c => String(c.empleado_id) === this.filtroBarberoId());
    return base.sort((a, b) => (b.id || 0) - (a.id || 0));
  });

  totalPaginasComisiones = computed(
    () => Math.ceil(this.comisionesFiltradas().length / this.itemsPorPagina()) || 1
  );

  comisionesPaginadas = computed(() => {
    const inicio = (this.paginaActualComisiones() - 1) * this.itemsPorPagina();
    return this.comisionesFiltradas().slice(inicio, inicio + this.itemsPorPagina());
  });

  cambiarFiltro() {
    this.paginaActualGastos.set(1);
    this.paginaActualComisiones.set(1);
  }

  cambiarPaginaGastos(nuevaPagina: number) {
    if (nuevaPagina >= 1 && nuevaPagina <= this.totalPaginasGastos()) {
      this.paginaActualGastos.set(nuevaPagina);
    }
  }

  cambiarPaginaComisiones(nuevaPagina: number) {
    if (nuevaPagina >= 1 && nuevaPagina <= this.totalPaginasComisiones()) {
      this.paginaActualComisiones.set(nuevaPagina);
    }
  }

  // Formularios
  gastoForm = this.fb.nonNullable.group({
    descripcion: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(1)]],
    metodoPago: ['', Validators.required],
    empleado_id: [''],
  });

  comisionForm = this.fb.nonNullable.group({
    empleado_id: ['', Validators.required],
    tipo: ['propina' as const, Validators.required],
    monto: [0, [Validators.required, Validators.min(0.1)]],
    descripcion: [''],
  });

  isEditModalOpen = signal<boolean>(false);
  editForm = this.fb.nonNullable.group({
    id: [0],
    descripcion: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(1)]],
    metodoPago: ['', Validators.required],
    empleado_id: [''],
  });

  isEditComisionModalOpen = signal<boolean>(false);
  editComisionForm = this.fb.nonNullable.group({
    id: [0],
    empleado_id: ['', Validators.required],
    tipo: ['propina' as 'propina' | 'producto' | 'servicio_extra', Validators.required],
    monto: [0, [Validators.required, Validators.min(0.1)]],
    descripcion: [''],
  });

  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });

  // --- PROPINAS Y COMISIONES EXTRAS ---
  private formatDateToDDMMYYYY(date: Date): string {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  }

  async registrarComision() {
    if (this.procesandoComision) return;
    if (this.comisionForm.invalid) {
      this.comisionForm.markAllAsTouched();
      this.toastService.show(
        'Por favor, selecciona un barbero e ingresa un monto válido mayor a 0.',
        'error'
      );
      return;
    }

    const formValues = this.comisionForm.getRawValue();
    const fechaActualStr = this.formatDateToDDMMYYYY(new Date());

    const nuevaComision: Omit<Comision, 'id' | 'created_at'> = {
      empleado_id: Number(formValues.empleado_id),
      tipo: formValues.tipo as 'propina' | 'producto' | 'servicio_extra',
      monto: Number(formValues.monto),
      descripcion: formValues.descripcion || undefined,
      fecha: fechaActualStr,
      estado: 'activo',
    };

    this.procesandoComision = true;
    try {
      const res = await this.comisionesService.agregarComision(nuevaComision);
      if (res) {
        this.toastService.show('Propina/Comisión registrada correctamente', 'success');
        this.comisionForm.reset({ empleado_id: '', tipo: 'propina', monto: 0, descripcion: '' });
        this.comisionForm.markAsPristine();
        this.comisionForm.markAsUntouched();
      } else {
        this.toastService.show('Error de conexión al guardar el registro.', 'error');
      }
    } finally {
      this.procesandoComision = false;
    }
  }

  abrirModalEditarComision(comision: Comision) {
    this.editComisionForm.patchValue({
      id: comision.id,
      empleado_id: comision.empleado_id.toString(),
      tipo: comision.tipo,
      monto: comision.monto,
      descripcion: comision.descripcion || '',
    });
    this.isEditComisionModalOpen.set(true);
  }

  async guardarEdicionComision() {
    if (this.procesandoComision) return;
    if (this.editComisionForm.invalid) {
      this.toastService.show('Verifica los datos ingresados.', 'error');
      return;
    }

    const val = this.editComisionForm.getRawValue();
    const cambios = {
      empleado_id: Number(val.empleado_id),
      tipo: val.tipo,
      monto: Number(val.monto),
      descripcion: val.descripcion || undefined,
    };

    this.procesandoComision = true;
    try {
      const ok = await this.comisionesService.actualizarComision(val.id, cambios);
      if (ok) {
        this.toastService.show('Registro extra actualizado', 'success');
        this.isEditComisionModalOpen.set(false);
      } else {
        this.toastService.show('Error de conexión al actualizar.', 'error');
      }
    } finally {
      this.procesandoComision = false;
    }
  }

  anularComision(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Anular Propina / Comisión',
      message:
        '¿Estás seguro de anular este ingreso extra? Dejará de sumar en el perfil y reportes del barbero.',
      type: 'danger',
      confirmText: 'Sí, Anular',
      action: async () => {
        try {
          const ok = await this.comisionesService.anularComision(id);
          if (ok) {
            this.toastService.show('Ingreso extra anulado', 'success');
          } else {
            this.toastService.show('Error de conexión al anular.', 'error');
          }
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  restaurarComision(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Restaurar Propina / Comisión',
      message:
        '¿Deseas restaurar este ingreso extra? Volverá a estar activo y sumará a los reportes del barbero.',
      type: 'info',
      confirmText: 'Sí, Restaurar',
      action: async () => {
        try {
          const ok = await this.comisionesService.restaurarComision(id);
          if (ok) {
            this.toastService.show('Ingreso extra restaurado', 'success');
          } else {
            this.toastService.show('Error de conexión al restaurar.', 'error');
          }
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  // --- GASTOS GENERALES (MODO PESIMISTA — toast gestionado por GastosService) ---
  async registrarGasto() {
    if (this.procesandoGasto) return;
    if (this.gastoForm.invalid) {
      this.gastoForm.markAllAsTouched();
      this.toastService.show('Por favor, completa la descripción y monto del gasto.', 'error');
      return;
    }

    const formValues = this.gastoForm.getRawValue();
    const fechaActual = new Date().toLocaleString('es-PE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const nuevoGasto: Gasto = {
      id: Date.now(),
      descripcion: formValues.descripcion,
      monto: formValues.monto,
      metodoPago: formValues.metodoPago,
      fecha: fechaActual,
      empleado_id: formValues.empleado_id ? Number(formValues.empleado_id) : null,
      estado: 'activo',
    };

    this.procesandoGasto = true;
    try {
      await this.gastosService.agregarGasto(nuevoGasto);
      this.gastoForm.reset({ descripcion: '', monto: 0, metodoPago: '', empleado_id: '' });
    } catch {
      // El toast de error ya fue emitido por GastosService
    } finally {
      this.procesandoGasto = false;
    }
  }

  abrirModalEditar(id: number) {
    const gasto = this.gastos().find(g => g.id === id);
    if (gasto) {
      this.editForm.patchValue({
        id: gasto.id,
        descripcion: gasto.descripcion,
        monto: gasto.monto,
        metodoPago: gasto.metodoPago,
        empleado_id: gasto.empleado_id ? gasto.empleado_id.toString() : '',
      });
      this.isEditModalOpen.set(true);
    }
  }

  async guardarEdicion() {
    if (this.procesandoGasto || this.editForm.invalid) return;
    const val = this.editForm.getRawValue();
    const cambios = {
      descripcion: val.descripcion,
      monto: val.monto,
      metodoPago: val.metodoPago,
      empleado_id: val.empleado_id ? Number(val.empleado_id) : null,
    };

    this.procesandoGasto = true;
    try {
      await this.gastosService.actualizarGasto(val.id, cambios);
      this.isEditModalOpen.set(false);
    } catch {
      // El toast de error ya fue emitido por GastosService
    } finally {
      this.procesandoGasto = false;
    }
  }

  anularGasto(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Anular Gasto',
      message: '¿Estás seguro de anular este gasto?',
      type: 'danger',
      confirmText: 'Sí, Anular',
      action: async () => {
        try {
          await this.gastosService.anularGasto(id);
        } catch {
          // Toast emitido por GastosService
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  liquidarAdelanto(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Liquidar Adelanto',
      message: '¿Confirmas que ya descontaste este adelanto?',
      type: 'info',
      confirmText: 'Sí, Liquidar',
      action: async () => {
        try {
          await this.gastosService.liquidarGasto(id);
        } catch {
          // Toast emitido por GastosService
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  restaurarGasto(id: number) {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Restaurar Gasto',
      message: '¿Restaurar este gasto?',
      type: 'info',
      confirmText: 'Sí, Restaurar',
      action: async () => {
        try {
          await this.gastosService.restaurarGasto(id);
        } catch {
          // Toast emitido por GastosService
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }

  getNombreEmpleado(id: number | null | undefined): string {
    if (!id) return '';
    const emp = this.staffService.empleados().find(e => Number(e.id) === Number(id));
    return emp ? `(Pago a: ${emp.nombre})` : '';
  }

  getNombreEmpleadoOnly(id: number): string {
    const emp = this.staffService.empleados().find(e => Number(e.id) === Number(id));
    return emp ? emp.nombre : 'Desconocido';
  }
}