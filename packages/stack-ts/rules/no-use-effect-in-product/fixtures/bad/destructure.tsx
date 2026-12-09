import React from "react";

const { useInsertionEffect } = React;

export const useStyle = (): void => {
  useInsertionEffect(() => {}, []);
};
