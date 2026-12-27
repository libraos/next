import type { LibraosCompanyGateway } from "@t3tools/contracts/libraosGateway";

/**
 * Cloud's line for a team whose models run on its company gateway, as Cloud words it, with the
 * gateway's address as a link. It stands in for the plan's use, limits, resets and credits.
 */
export function LibraosCompanyGatewayLine({
  gateway,
}: {
  readonly gateway: LibraosCompanyGateway;
}) {
  const { url, message } = gateway;
  const at = url === null ? -1 : message.indexOf(url);
  if (url === null || at < 0) return message;
  return (
    <>
      {message.slice(0, at)}
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        className="underline underline-offset-4"
      >
        {url}
      </a>
      {message.slice(at + url.length)}
    </>
  );
}
