import Table from "../../components/Table";
import type { GameUI } from "../ui";

function Hint() {
  return <small className="hint">Проверка соединения без карт</small>;
}

export const previewUI: GameUI = {
  defaults: () => ({}),
  Summary: Hint,
  Match: ({ room, userId, host, send }) => (
    <>
      <Table room={room} id={userId} />
      <Hint />
      {host && (
        <div className="actions">
          <button
            className="primary"
            onClick={() => send("finish-preview", { gameId: room.gameId })}
          >
            Завершить тестовую партию
          </button>
        </div>
      )}
    </>
  ),
};
