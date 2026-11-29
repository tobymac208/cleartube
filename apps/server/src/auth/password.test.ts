import { describe, expect, it } from "vitest";
import { getDummyHash, hashPassword, verifyPassword } from "./password";

const cheap = { N: 1024, r: 8, p: 1 };

describe("password hashing", () => {
  it("round-trips and rejects the wrong password", async () => {
    const hash = await hashPassword("violet kettle orbit drum", cheap);
    expect(hash.startsWith("scrypt$1024$8$1$")).toBe(true);
    expect(await verifyPassword("violet kettle orbit drum", hash)).toBe(true);
    expect(await verifyPassword("violet kettle orbit drun", hash)).toBe(false);
  });

  it("makes the dummy hash with the same parameters as real accounts (equal timing)", async () => {
    const dummy = await getDummyHash(cheap);
    expect(dummy.startsWith("scrypt$1024$8$1$")).toBe(true);
    expect(await getDummyHash(cheap)).toBe(dummy); // cached per parameter set
  });
});
