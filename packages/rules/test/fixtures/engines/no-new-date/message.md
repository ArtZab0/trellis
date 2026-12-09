Do not call `new Date()`. Read time through the Clock service. Only `live/` code may use the real clock.

Fix: inject the `Clock` service and read the time from it.
