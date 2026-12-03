import { TsdownPlugin } from "tsdown";
//#region src/utils/tsdown.d.ts
interface DshClientHoistOptions {
  /**
   * Update the package.json "files" array so the emitted client.deps.json is published.
   * Set to false to fail the build instead of touching the working tree.
   * @default true
   */
  files?: boolean;
}
declare function DshClientHoist(options?: DshClientHoistOptions): TsdownPlugin;
//#endregion
export { DshClientHoist, DshClientHoistOptions };