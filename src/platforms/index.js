import { createRegistry } from "../core/platforms.js";
import fanqie from "./fanqie/index.js";
import qidian from "./qidian/index.js";

export const platforms = createRegistry([fanqie, qidian]);
