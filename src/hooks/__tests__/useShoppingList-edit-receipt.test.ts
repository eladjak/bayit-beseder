import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useShoppingList } from '../useShoppingList';

const spies = vi.hoisted(() => ({ order: vi.fn(), getUser: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: () => true,
  createClient: () => ({
    from: () => ({ select: () => ({ order: spies.order }), update: spies.update }),
    auth: { getUser: spies.getUser },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => {},
  }),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const item = {
  id: 'item-1', title: 'Milk', category: 'food', quantity: 1, unit: null,
  checked: false, added_by: 'fixture', created_at: '2026-12-30T12:00:00Z',
};

function updateResponse(value: unknown) {
  spies.update.mockReturnValue({
    eq: () => Object.assign(Promise.resolve(value), {
      select: () => ({ maybeSingle: () => Promise.resolve(value) }),
    }),
  });
}

describe('shopping edit receipts', () => {
  beforeEach(() => {
    localStorage.clear();
    spies.order.mockReset().mockResolvedValue({ data: [item], error: null });
    spies.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'fixture' } }, error: null });
    spies.update.mockReset();
  });

  it('confirms the row before reporting success', async () => {
    updateResponse({ data: { id: item.id }, error: null });
    const { result } = renderHook(useShoppingList);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { expect(await result.current.editItem(item.id, { quantity: 2 })).toBe(true); });
    expect(result.current.items[0]?.quantity).toBe(2);
  });

  it.each([
    { data: null, error: { message: 'unavailable' } },
    { data: null, error: null },
  ])('restores the row on a rejected or missing update', async (response) => {
    updateResponse(response);
    const { result } = renderHook(useShoppingList);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { expect(await result.current.moveItemToCategory(item.id, 'household')).toBe(false); });
    expect(result.current.items[0]?.category).toBe(item.category);
  });

  it('blocks a second edit of the same item while allowing a different item', async () => {
    const other = { ...item, id: 'item-2', title: 'Bread' };
    spies.order.mockResolvedValue({ data: [item, other], error: null });
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    spies.update
      .mockReturnValueOnce({ eq: () => ({ select: () => ({ maybeSingle: () => pending }) }) })
      .mockReturnValueOnce({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: other.id }, error: null }) }) }) });

    const { result } = renderHook(useShoppingList);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {
      const first = result.current.editItem(item.id, { quantity: 2 });
      expect(await result.current.editItem(item.id, { quantity: 3 })).toBe(false);
      expect(await result.current.editItem(other.id, { title: 'Sourdough' })).toBe(true);
      finish({ data: null, error: { message: 'unavailable' } });
      expect(await first).toBe(false);
    });
    expect(result.current.items.map(({ title, quantity }) => [title, quantity]))
      .toEqual([['Milk', 1], ['Sourdough', 1]]);
    expect(spies.update).toHaveBeenCalledTimes(2);
  });

  it('does not silently write a signed-out server edit to the device', async () => {
    spies.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const { result } = renderHook(useShoppingList);
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { expect(await result.current.editItem(item.id, { title: 'Tea' })).toBe(false); });
    expect(result.current.items[0]?.title).toBe(item.title);
    expect(spies.update).not.toHaveBeenCalled();
    expect(localStorage.getItem('bayit-beseder-shopping-list')).toBeNull();
  });
});
