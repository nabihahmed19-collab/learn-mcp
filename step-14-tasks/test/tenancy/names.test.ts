import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { reopenEnvelope } from "../../src/tenant/context.ts";
import { tenantKey, tenantObjectName, tenantRunId, toEnvelope } from "../../src/tenant/names.ts";
import { connect, removeMember, setRole } from "../helpers.ts";

const a = { orgId: "org-a", userId: "user-1" };

describe("tenant names", () => {
	it("start with the company, and are never the same for two companies or two people", () => {
		expect(tenantKey(a, "settings")).toBe("org:org-a:settings");
		expect(tenantObjectName(a)).toBe("org:org-a:user:user-1");
		expect(tenantKey({ orgId: "org-b" }, "settings")).not.toBe(tenantKey(a, "settings"));
		expect(tenantObjectName({ ...a, userId: "user-2" })).not.toBe(tenantObjectName(a));
	});

	it("refuse a part that could reach into another company's names", () => {
		for (const part of ["", "x:org:org-b", ":"]) expect(() => tenantKey(a, part)).toThrow();
		expect(() => tenantKey({ orgId: "org-a:user:x" }, "settings")).toThrow();
		expect(() => tenantObjectName({ orgId: "", userId: "user-1" })).toThrow();
	});

	it("give a Workflow run an ID that starts with the company, in letters that Cloudflare allows", () => {
		expect(tenantRunId(a, "r1")).toBe("org-org-a-run-r1");
		expect(tenantRunId({ orgId: "org-b" }, "r1")).not.toBe(tenantRunId(a, "r1"));
		for (const orgId of ["a:b", "a/b", "x".repeat(100)]) expect(() => tenantRunId({ orgId }, "r1")).toThrow();
	});
});

describe("a tenant envelope", () => {
	it("carries the company, the person and the request, and no role", () => {
		expect(toEnvelope({ ...a, role: "admin" } as typeof a, "req-1")).toEqual({ orgId: "org-a", userId: "user-1", requestId: "req-1" });
	});

	it("is checked again when it is opened: a demotion counts, and a removal stops the work", async () => {
		const person = await connect("Worker");
		const envelope = toEnvelope(person, "req-1");
		expect(await reopenEnvelope(env.AUTH_DB, envelope)).toMatchObject({ role: "admin", tier: "shared" });
		await setRole(person.orgId, person.userId, "member");
		expect(await reopenEnvelope(env.AUTH_DB, envelope)).toMatchObject({ role: "member" });
		await removeMember(person.orgId, person.userId);
		expect(await reopenEnvelope(env.AUTH_DB, envelope)).toBeNull();
	});
});
