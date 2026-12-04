import { Buffer } from "buffer";

/** web3.js / anchor reach for a global Buffer in the browser. Import this first in wallet code. */
const g = globalThis as unknown as { Buffer?: typeof Buffer };
if (typeof window !== "undefined" && !g.Buffer) g.Buffer = Buffer;

export {};
