export type Capacity = "workspaces" | "members" | "resources" | "submissions";

export interface EntitlementPolicy {
  provisionCustomer(customerId: string, createdAt: string): Promise<void>;
  assertWritable(customerId: string): Promise<void>;
  assertCapacity(customerId: string, capacity: Capacity, currentCount: number, incoming?: number): Promise<void>;
}

export const unlimitedEntitlements: EntitlementPolicy = {
  async provisionCustomer() {},
  async assertWritable() {},
  async assertCapacity() {},
};
