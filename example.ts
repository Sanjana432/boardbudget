export const example = {
  board: {
    name: "Field sensor gateway",
    rails: [
      { id: "logic", label: "Logic", voltageMv: 3300, ratedMa: 1000, usablePercent: 80 },
      { id: "radio", label: "Radio & accessory", voltageMv: 5000, ratedMa: 2000, usablePercent: 75 },
    ],
    components: [
      { id: "cpu", label: "Controller", rail: "logic", currents: { idle: 100, active: 300, startup: 420 } },
      { id: "sensors", label: "Sensor array", rail: "logic", currents: { idle: 40, active: 140, startup: 180 } },
      { id: "radio_tx", label: "Radio module", rail: "radio", currents: { idle: 180, active: 500, startup: 1100 } },
      { id: "aux", label: "Accessory", rail: "radio", currents: { idle: 60, active: 280, startup: 520 } },
    ],
  },
  change: { componentId: "aux", mode: "startup", currentMa: 300 },
};
