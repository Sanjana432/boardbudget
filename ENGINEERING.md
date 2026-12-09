# Engineering walkthrough

## Reproduce the comparison

Use the [README setup](README.md) to start the bundled demo and run the checks.

Compare the simultaneous startup and staggered candidate against the same 1,500 mA rail. Inspect the load around each component start and end.

## Verify the result

The sample crosses the limit at 1,620 mA and the candidate peaks at 1,400 mA. The result should point to the overlapping startup profiles that create each peak.

## Explain the tradeoff

The timeline models specified steady and inrush current. Electrical signoff additionally needs voltage droop, transient response, board impedance, and component tolerances.
