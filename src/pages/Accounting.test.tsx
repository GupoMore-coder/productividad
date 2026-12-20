import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Accounting from './Accounting';
import type { ServiceOrder } from '../context/OrderContext';

const { orderState, exportAccountingToExcel } = vi.hoisted(() => ({
  orderState: {
    orders: [] as ServiceOrder[],
    loading: false,
  },
  exportAccountingToExcel: vi.fn(),
}));

vi.mock('../context/OrderContext', () => ({
  useOrders: () => orderState,
}));

vi.mock('../utils/excelExport', () => ({
  exportAccountingToExcel,
}));

vi.mock('../utils/haptics', () => ({
  triggerHaptic: vi.fn(),
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <Accounting />
    </MemoryRouter>,
  );
}

function order(overrides: Partial<ServiceOrder> = {}): ServiceOrder {
  const now = new Date().toISOString();
  return {
    id: 'ord-1',
    customerName: 'Taller Luna',
    customerPhone: '3000000000',
    services: ['Impresión'],
    notes: '',
    responsible: 'Ana',
    createdAt: now,
    deliveryDate: now,
    createdBy: 'ana',
    status: 'en_proceso',
    paymentStatus: 'abono',
    totalCost: 150000,
    depositAmount: 50000,
    pendingBalance: 100000,
    photos: [],
    history: [
      {
        id: 'pay-1',
        timestamp: now,
        type: 'financiero',
        userName: 'Ana',
        description: 'Abono de $ 50.000',
      },
    ],
    recordType: 'orden',
    ...overrides,
  };
}

describe('Accounting', () => {
  beforeEach(() => {
    orderState.orders = [];
    orderState.loading = false;
    exportAccountingToExcel.mockReset();
    exportAccountingToExcel.mockResolvedValue(undefined);
  });

  it('shows a loading state', () => {
    orderState.loading = true;
    renderPage();
    expect(screen.getByText('Cargando el balance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /generando excel|exportar a excel/i })).toBeDisabled();
  });

  it('shows an empty state when there are no real orders', () => {
    orderState.orders = [order({ is_demo: true })];
    renderPage();
    expect(screen.getByRole('heading', { name: 'Aún no hay movimientos contables' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ir a órdenes' })).toHaveAttribute('href', '/orders');
  });

  it('shows the month totals, open balance, and a payment', () => {
    orderState.orders = [order()];
    renderPage();
    expect(screen.getByRole('heading', { name: 'Balance contable' })).toBeInTheDocument();
    expect(screen.getByText('Ventas brutas')).toBeInTheDocument();
    expect(screen.getByText('Taller Luna')).toBeInTheDocument();
    expect(screen.getByText('1 orden abierta')).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '33');
  });

  it('reports a failed export without leaving the page', async () => {
    orderState.orders = [order()];
    exportAccountingToExcel.mockRejectedValue(new Error('disk'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Exportar a Excel' }));
    expect(await screen.findByRole('status')).toHaveTextContent('No se pudo generar el archivo');
  });
});
