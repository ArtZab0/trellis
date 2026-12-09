import * as React from "react";
import { Fragment } from "react";
import { Button, Stack } from "@trellis/ui-kit";
import * as ui from "@trellis/ui-kit";

export const Toolbar = () => (
  <>
    <Stack>
      <Button>Save</Button>
      <ui.Button>Cancel</ui.Button>
    </Stack>
    <Fragment>
      <Button>Help</Button>
    </Fragment>
    <React.Fragment>
      <Button>More</Button>
    </React.Fragment>
  </>
);
