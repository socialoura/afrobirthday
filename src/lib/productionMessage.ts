const VIDEO_REMARK = `remark: blue pants   danse
kiss photo`;

export function formatProductionMessage(message: string | null | undefined): string {
  const customerMessage = message?.trim();
  return customerMessage ? `${customerMessage}\n${VIDEO_REMARK}` : VIDEO_REMARK;
}
