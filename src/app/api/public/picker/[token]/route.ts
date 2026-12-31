import { db } from "@/db/client";
import { PICKER_PAGE_LIMIT, pickerPageOrRefuse } from "@/domain/picker-links";
import { limitRequests } from "@/domain/request-limits";
import { visitorAddress } from "../../../request";
import { failure, success } from "../../../response";

export const runtime = "nodejs";

type Params = { params: Promise<{ token: string }> };

/** The picker's own page (#1190). Every link that does not work answers the same `NOT_FOUND`. The secret is never logged. */
export async function GET(request: Request, { params }: Params) {
  try {
    await limitRequests(db(), PICKER_PAGE_LIMIT, visitorAddress(request));
    const response = success(await pickerPageOrRefuse(db(), (await params).token), request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    const response = failure(error, request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
