import { describe, expect, it } from "vitest";
import { SupabaseAuthAdapter } from "./index.js";

describe("SupabaseAuthAdapter", () => {
  it("maps a Supabase session to the common auth contract", async () => {
    const client = { auth: { getSession: async () => ({ data: { session: { user: { id: "u1", email: "a@b.com" } } }, error: null }) } };
    const state = await new SupabaseAuthAdapter(client as never).current();
    expect(state?.user).toEqual({ id: "u1", email: "a@b.com" });
  });

  it("returns an easy message for invalid credentials", async () => {
    const client = { auth: { signInWithPassword: async () => ({ data: { session: null }, error: { message: "Invalid login credentials" } }) } };
    await expect(new SupabaseAuthAdapter(client as never).signIn({ email: "a@b.com", password: "bad" })).rejects.toThrow("이메일 또는 비밀번호");
  });

  it("delegates a password update without storing the password", async () => {
    let received: unknown;
    const client = {
      auth: {
        updateUser: async (value: unknown) => {
          received = value;
          return { error: null };
        },
      },
    };
    await new SupabaseAuthAdapter(client as never).updatePassword("new-password");
    expect(received).toEqual({ password: "new-password" });
  });

  it("emits only the Supabase password recovery event", () => {
    let handler: ((event: string) => void) | undefined;
    let calls = 0;
    let unsubscribed = false;
    const client = {
      auth: {
        onAuthStateChange: (listener: (event: string) => void) => {
          handler = listener;
          return { data: { subscription: { unsubscribe: () => { unsubscribed = true; } } } };
        },
      },
    };
    const unsubscribe = new SupabaseAuthAdapter(client as never).onPasswordRecovery(() => { calls += 1; });
    handler?.("SIGNED_IN");
    handler?.("PASSWORD_RECOVERY");
    expect(calls).toBe(1);
    unsubscribe();
    expect(unsubscribed).toBe(true);
  });
});
