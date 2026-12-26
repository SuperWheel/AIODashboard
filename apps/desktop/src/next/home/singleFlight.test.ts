import { describe, expect, it } from "vitest";
import { singleFlight } from "./singleFlight";

function harness() {
  const finish: (() => void)[] = [];
  const load = singleFlight(() => new Promise<void>((resolve) => finish.push(resolve)));
  const settle = async (i: number) => {
    finish[i]();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { load, finish, settle };
}

describe("singleFlight", () => {
  it("轮询撞上慢读取时跳过", async () => {
    const { load, finish, settle } = harness();
    load(true);
    load(false);
    load(false);
    expect(finish).toHaveLength(1);
    await settle(0);
    expect(finish).toHaveLength(1);
    load(false);
    expect(finish).toHaveLength(2);
  });

  it("强制读取在当前这次之后只补一次", async () => {
    const { load, finish, settle } = harness();
    load(false);
    load(true);
    load(true);
    expect(finish).toHaveLength(1);
    await settle(0);
    expect(finish).toHaveLength(2);
    await settle(1);
    expect(finish).toHaveLength(2);
  });
});
