import { useEffect, useLayoutEffect, useInsertionEffect } from "react";

export const useAll = (): void => {
  useEffect(() => {}, []);
  useLayoutEffect(() => {}, []);
  useInsertionEffect(() => {}, []);
};
