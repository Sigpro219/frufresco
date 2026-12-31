import { pickPreferredInventoryWarehouse } from '@/lib/governance/sitesCatalog';

export interface ActiveInventoryWarehouse {
    id: string;
    name: string;
    code: string | null;
    location: string | null;
    is_active: boolean;
    is_inventory_enabled: boolean;
}

export interface WarehouseFilterQuery {
    eq(column: string, value: boolean): WarehouseFilterQuery;
    order(
        column: string,
        options: { ascending: boolean }
    ): PromiseLike<{ data: ActiveInventoryWarehouse[] | null; error: unknown }>;
}

export interface WarehouseReaderClient {
    from(table: 'warehouses'): {
        select(columns: string): WarehouseFilterQuery;
    };
}

/**
 * Lists all active warehouses enabled for inventory operations, ordered by id ASC.
 */
export async function listActiveInventoryWarehouses(
    client: WarehouseReaderClient
): Promise<ActiveInventoryWarehouse[]> {
    const { data, error } = await client
        .from('warehouses')
        .select('id, name, code, location, is_active, is_inventory_enabled')
        .eq('is_active', true)
        .eq('is_inventory_enabled', true)
        .order('id', { ascending: true });

    if (error || !data) {
        return [];
    }

    return data;
}

/**
 * Resolves the default active inventory warehouse record (prioritizing BODEGA_PRINCIPAL).
 */
export async function resolveDefaultInventoryWarehouse(
    client: WarehouseReaderClient
): Promise<ActiveInventoryWarehouse | null> {
    const rows = await listActiveInventoryWarehouses(client);
    return pickPreferredInventoryWarehouse(rows);
}

/**
 * Resolves the default active inventory warehouse ID (prioritizing BODEGA_PRINCIPAL).
 */
export async function resolveDefaultInventoryWarehouseId(
    client: WarehouseReaderClient
): Promise<string | null> {
    const warehouse = await resolveDefaultInventoryWarehouse(client);
    return warehouse?.id ?? null;
}
