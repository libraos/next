import { ScheduledTaskError } from "@t3tools/contracts/scheduledTask";
import { automationProductProfile } from "@t3tools/shared/agentdProductProfile";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";

const unavailable = () =>
  Effect.fail(
    new ScheduledTaskError({
      message:
        "Scheduled tasks are not offered in LibraOS Next. Use LibraOS Engine schedules instead.",
    }),
  );

const noTasks = { tasks: [] };
const layerDisabled = Layer.succeed(ScheduledTaskService.ScheduledTaskService, {
  list: Effect.fn("ScheduledTaskProfile.list")(() => Effect.succeed(noTasks)),
  find: Effect.fn("ScheduledTaskProfile.find")(() => Effect.succeed(null)),
  findSettled: Effect.fn("ScheduledTaskProfile.findSettled")(() => Effect.succeed(null)),
  subscribeList: () => Stream.succeed(noTasks),
  upsert: unavailable,
  setEnabled: unavailable,
  delete: unavailable,
  deleteForThread: Effect.fn("ScheduledTaskProfile.deleteForThread")(() => Effect.void),
  moveThreadTasks: Effect.fn("ScheduledTaskProfile.moveThreadTasks")(() => Effect.void),
  runNow: unavailable,
  rotateWebhookToken: unavailable,
  listWebhookDeliveries: unavailable,
  getWebhookDelivery: unavailable,
  triggerWebhook: Effect.fn("ScheduledTaskProfile.triggerWebhook")(() =>
    Effect.succeed({ _tag: "disabled" as const }),
  ),
});

export const layer = automationProductProfile.scheduledTasks
  ? ScheduledTaskService.layer
  : layerDisabled;
