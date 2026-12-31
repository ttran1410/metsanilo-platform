/** happy-dom prints an error for each frame that it does not load. This gives every frame an empty page instead, without the network. */
export function emptyFrames() {
  const { settings } = (window as unknown as { happyDOM: { settings: { enableIframePageLoading: boolean; disableIframePageLoading: boolean; fetch: { interceptor: unknown } } } }).happyDOM;
  settings.enableIframePageLoading = true;
  settings.disableIframePageLoading = false;
  settings.fetch.interceptor = { beforeAsyncRequest: async ({ window: { Response } }: { window: typeof globalThis }) => new Response("", { headers: { "content-type": "text/html" } }) };
}
