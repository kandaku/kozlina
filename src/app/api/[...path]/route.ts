import process from "node:process";
export const dynamic = "force-dynamic";
function dispatch(req: Request) {
  const handler = (
    process as NodeJS.Process & {
      kozelApi?: (req: Request) => Promise<Response>;
    }
  ).kozelApi;
  return handler
    ? handler(req)
    : Response.json(
        {
          error: {
            message: "Запустите сервер через npm start",
            code: "NO_SERVER",
          },
        },
        { status: 503 },
      );
}
export {
  dispatch as GET,
  dispatch as POST,
  dispatch as DELETE,
  dispatch as PATCH,
};
