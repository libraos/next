import { createFileRoute, redirect } from "@tanstack/react-router";

import { WrappedPage } from "../components/wrapped/WrappedPage";
import { productProfile } from "../productProfile";
import { markWrappedOpened } from "../state/wrappedNotice";

export const Route = createFileRoute("/wrapped")({
  beforeLoad: () => {
    if (!productProfile.wrapped) throw redirect({ to: "/", replace: true });
  },
  onEnter: markWrappedOpened,
  component: WrappedPage,
});
