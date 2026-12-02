// This temporary staging origin serves no Manager routes, assets, or data.
export default {
  fetch() {
    return new Response(null, {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "X-Thebe-Manager-Staging-Probe": "inert-origin",
      },
    });
  },
};
