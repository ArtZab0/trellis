import * as React from "react";
import { useEffectEvent, useMemo, useState } from "react";
import { useEffect } from "./own-hooks";

export const useCounter = (): number => {
  const [n] = useState(0);
  const doubled = useMemo(() => n * 2, [n]);
  const onTick = useEffectEvent(() => doubled);
  useEffect(onTick);
  return React.useMemo(() => doubled, [doubled]);
};
