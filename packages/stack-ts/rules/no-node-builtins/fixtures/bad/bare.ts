import { join } from "path";
import * as os from "os";

export const tmp = join(os.tmpdir(), "x");
