export type ClientGpsPatchResult = {
    profileId: string | null;
    updatedOrderIds: string[];
    latitude: number;
    longitude: number;
};

export function applyClientGpsPatchToOrders<
    T extends {
        id: string;
        profile_id?: string | null;
        latitude?: number;
        longitude?: number;
        profiles?: { latitude?: number | null; longitude?: number | null } | null;
    }
>(orders: T[], patch: ClientGpsPatchResult): T[] {
    const idSet = new Set(patch.updatedOrderIds);
    return orders.map((order) => {
        const matchesId = idSet.has(order.id);
        const matchesProfile =
            Boolean(patch.profileId) && order.profile_id === patch.profileId;
        if (!matchesId && !matchesProfile) return order;

        return {
            ...order,
            latitude: patch.latitude,
            longitude: patch.longitude,
            ...(order.profiles !== undefined
                ? {
                      profiles: order.profiles
                          ? {
                                ...order.profiles,
                                latitude: patch.latitude,
                                longitude: patch.longitude,
                            }
                          : {
                                latitude: patch.latitude,
                                longitude: patch.longitude,
                            },
                  }
                : {}),
        };
    });
}
