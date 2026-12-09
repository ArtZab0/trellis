import React from "react";

export const useMount = (): void => {
  React["useEffect"](() => {}, []);
};
