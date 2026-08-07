import type { AnnaRuntime, AnnaRuntimeSdkModule } from "../types/anna-runtime";

const RUNTIME_SDK_URL = "/static/anna-apps/_sdk/latest/index.js";

let runtimePromise: Promise<AnnaRuntime> | undefined;

async function connectRuntime(): Promise<AnnaRuntime> {
  const sdk = (await import(
    /* @vite-ignore */ RUNTIME_SDK_URL
  )) as AnnaRuntimeSdkModule;

  if (!sdk.AnnaAppRuntime?.connect) {
    throw new Error("Anna App Runtime SDK is unavailable in this iframe.");
  }

  return sdk.AnnaAppRuntime.connect();
}

export function getAnnaRuntime(): Promise<AnnaRuntime> {
  runtimePromise ??= connectRuntime();
  return runtimePromise;
}

export function resetAnnaRuntimeForTests(): void {
  runtimePromise = undefined;
}

