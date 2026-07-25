import { describe, expect, it } from "vitest";
import type { MissionDefinition, MissionId } from "@mission-studio/core";
import type { MissionRepository } from "@mission-studio/core";
import { BidirectionalSyncEngine, MissionPullEngine, SyncEngine, type SyncOperation, type SyncQueue } from "@mission-studio/sync-engine";
import { SupabaseMissionConnector } from "./index.js";

const mission: MissionDefinition = {
  id: "mission" as MissionId, title: "Server", description: "", status: "draft", checkpoints: [], tags: [], metadata: {},
  createdAt: "2026-07-22T00:00:00.000Z", updatedAt: "2026-07-22T00:00:00.000Z",
  rules: { completion: { mode: "all", requiredCount: 0, enforceOrder: false }, reward: { enabled: false, title: "", description: "" } },
};

class Queue implements SyncQueue {
  private operations: SyncOperation[] = [];
  async list() { return [...this.operations]; }
  async put(operation: SyncOperation) { this.operations = [...this.operations.filter((item) => item.id !== operation.id), operation]; }
  async remove(id: string) { this.operations = this.operations.filter((item) => item.id !== id); }
}

class LocalRepository implements MissionRepository {
  private missions: MissionDefinition[] = [];
  async list() { return [...this.missions]; }
  async findById(id: MissionId) { return this.missions.find((item) => item.id === id) ?? null; }
  async save(value: MissionDefinition) { this.missions = [...this.missions.filter((item) => item.id !== value.id), structuredClone(value)]; }
  async delete(id: MissionId) {
    const before = this.missions.length;
    this.missions = this.missions.filter((item) => item.id !== id);
    return before !== this.missions.length;
  }
}

describe("SupabaseMissionConnector", () => {
  it("maps a mission to a vendor row only inside the connector", async () => {
    let row: Record<string, unknown> | undefined;
    const client = { from: () => ({ upsert: async (value: Record<string, unknown>) => { row = value; return { error: null }; } }) };
    await new SupabaseMissionConnector(client as never).upsert(mission);
    expect(row?.id).toBe("mission"); expect(row?.document).toEqual(mission);
  });
  it("returns a simple server error", async () => {
    const client = { from: () => ({ upsert: async () => ({ error: { message: "denied" } }) }) };
    await expect(new SupabaseMissionConnector(client as never).upsert(mission)).rejects.toThrow("서버 저장 실패: denied");
  });
  it("maps active and deleted rows to vendor-neutral snapshots", async () => {
    const rows = [{ id: "mission", document: mission, updated_at: mission.updatedAt, deleted_at: null }, { id: "deleted", document: null, updated_at: mission.updatedAt, deleted_at: mission.updatedAt }];
    const client = { from: () => ({ select: async () => ({ data: rows, error: null }) }) };
    const snapshots = await new SupabaseMissionConnector(client as never).listSnapshots();
    expect(snapshots.map((item) => item.state)).toEqual(["active", "deleted"]);
  });

  it("pulls before uploading a signed-in user's queued mission", async () => {
    const calls: string[] = [];
    let uploaded: Record<string, unknown> | undefined;
    const table = {
      select: async () => {
        calls.push("select");
        return { data: [], error: null };
      },
      upsert: async (value: Record<string, unknown>) => {
        calls.push("upsert");
        uploaded = value;
        return { error: null };
      },
    };
    const connector = new SupabaseMissionConnector({ from: () => table } as never);
    const queue = new Queue();
    await queue.put({ id: "pending-1", type: "upsert", mission, queuedAt: mission.updatedAt, attempts: 0 });

    const report = await new BidirectionalSyncEngine(
      new MissionPullEngine(new LocalRepository(), queue, connector),
      new SyncEngine(queue, connector),
    ).synchronize();

    expect(calls).toEqual(["select", "upsert"]);
    expect(uploaded?.document).toEqual(mission);
    expect(report.upload).toEqual({ state: "synced", completed: 1, pending: 0, errors: [] });
    expect(await queue.list()).toHaveLength(0);
  });

  it("keeps queued work when Supabase rejects an unauthenticated write", async () => {
    const table = {
      select: async () => ({ data: [], error: null }),
      upsert: async () => ({ error: { message: "not authenticated" } }),
    };
    const connector = new SupabaseMissionConnector({ from: () => table } as never);
    const queue = new Queue();
    await queue.put({ id: "pending-1", type: "upsert", mission, queuedAt: mission.updatedAt, attempts: 0 });

    const report = await new BidirectionalSyncEngine(
      new MissionPullEngine(new LocalRepository(), queue, connector),
      new SyncEngine(queue, connector),
    ).synchronize();

    expect(report.upload?.state).toBe("error");
    expect(report.upload?.pending).toBe(1);
    expect(report.upload?.errors[0]).toContain("not authenticated");
    expect((await queue.list())[0]?.attempts).toBe(1);
  });
});
