import { updateNotificationReadState } from "../../read-state";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return updateNotificationReadState(request, params, false);
}
