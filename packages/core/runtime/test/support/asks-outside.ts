export async function waits(url: string, options?: RequestInit): Promise<string> {
  const answer = await fetch(url, options);
  return answer.text();
}
const handsOn = (url: string) => fetch(url);
export const through = async (url: string) => handsOn(url);
export const together = (url: string, other: Promise<unknown>) => Promise.all([other, waits(url)]);
export async function wraps(url: string): Promise<string> {
  try {
    return await waits(url);
  } catch (cause) {
    throw new Error("ana@example.com", { cause });
  }
}
export const both = (url: string, options: RequestInit) => [fetch(url, options), fetch(url, options)] as const;
