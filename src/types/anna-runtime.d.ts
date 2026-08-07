export interface AnnaStorageGetResult {
  value: unknown;
  // Current APS responses always include this flag. The pinned local legacy
  // runtime may omit it and return only { value }.
  exists?: boolean;
  etag?: string;
  generation?: number;
}

export interface AnnaStorageSetResult {
  etag?: string;
  generation?: number;
  size_bytes?: number;
}

export interface AnnaRuntime {
  storage: {
    get(args: { key: string }): Promise<AnnaStorageGetResult>;
    set(args: {
      key: string;
      value: unknown;
      if_match?: string;
    }): Promise<AnnaStorageSetResult>;
  };
  tools: {
    invoke(args: {
      tool_id: string;
      method: string;
      args: Record<string, unknown>;
      timeoutMs?: number;
    }): Promise<unknown>;
  };
}

export interface AnnaRuntimeSdkModule {
  AnnaAppRuntime: {
    connect(): Promise<AnnaRuntime>;
  };
}
