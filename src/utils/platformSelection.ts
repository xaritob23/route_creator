/** A concrete or sole platform can be added directly; alternatives require a choice. */
export function selectPlatformOrOpenPicker(
  platform: number | undefined,
  add: (platform: number | null) => void,
  openPicker: () => void,
  options?: readonly { node: number; stopId: string }[],
  stopId?: string,
) {
  if (platform !== undefined) add(platform)
  else if (options && options.length <= 1 && (!options.length || options[0].stopId === stopId)) add(options[0]?.node ?? null)
  else openPicker()
}
