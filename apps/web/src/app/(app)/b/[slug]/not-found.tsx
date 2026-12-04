import { Suspense } from "react";
import { FreshRetry } from "@/components/app/FreshRetry";
import { NotFoundPanel } from "@/components/app/NotFoundPanel";

export default function BattleNotFound() {
  return (
    <>
      <Suspense>
        <FreshRetry />
      </Suspense>
      <NotFoundPanel label="BATTLE NOT FOUND" />
    </>
  );
}
