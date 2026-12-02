// Disaggregation — placeholder. Listed in the tool switcher as 'Coming soon' until the tool is built.
// To open it up: add its params, starters and render, then set locked to false.

const params = [];

// Locked tools are never rendered. Receives (painter, params, { w, h, t, transparent, media }) like the others.
function render() {}

export default {
  id: 'disaggregation',
  name: 'Disaggregation',
  locked: true, // shown as 'Coming soon' in the switcher; set to false to open it up
  tagline: 'Coming soon',
  params,
  starters: [],
  render,
};
