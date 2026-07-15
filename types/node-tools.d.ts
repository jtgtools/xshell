/**
 * Minimal Node declarations for offline benchmark/reference tools.
 * The engine intentionally has no @types/node dependency yet.
 */
declare module 'fs' {
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readFileSync(path: string, encoding: string): string;
  export function readdirSync(path: string): string[];
  export function writeFileSync(path: string, data: string, encoding: string): void;
  export function appendFileSync(path: string, data: string, encoding: string): void;
}
declare module 'path' {
  export function join(...parts: string[]): string;
}
declare module 'child_process' {
  export function execFileSync(command: string, args?: string[], options?: {
    cwd?: string; stdio?: 'pipe'; timeout?: number;
  }): Uint8Array;
  export function spawnSync(command: string, args?: string[], options?: {
    stdio?: 'pipe'; timeout?: number;
  }): { error?: Error; stdout: Uint8Array; status: number | null };
}
declare const process: {
  env: Record<string, string | undefined>;
  cwd(): string;
  exit(code?: number): never;
  exitCode?: number;
};
