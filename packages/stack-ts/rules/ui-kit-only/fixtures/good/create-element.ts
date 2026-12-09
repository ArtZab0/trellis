import * as React from "react";
import { Fragment, createContext } from "react";
import { createElement } from "./own-elements";

declare const Button: () => unknown;
declare const tag: string;

export const ctx = createContext(0);
export const a = React.createElement(Button);
export const b = React.createElement(Fragment, null);
export const c = React.createElement(tag);
export const d = createElement(1);
