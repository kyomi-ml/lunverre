import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function previous(dir) {
  const name = path.join(dir, 'nfa-hub.sqlite');
  const old = new DatabaseSync(name);
  old.exec(
    "PRAGMA user_version=2;CREATE TABLE users AS SELECT 1 id,'Europe/Moscow' tz,1 onboarded,5 active_preset_id;CREATE TABLE meta(key,value);CREATE TABLE presets AS SELECT 5 id,1 user_id,'A' name,'{}' filters;CREATE TABLE watchlist AS SELECT 11 account_id,10 last_price,'заметка' note,123 target_price,500 created_at;CREATE TABLE marks AS SELECT 11 account_id,'favorite' state,400 updated_at;CREATE TABLE orders AS SELECT 'r1' order_id, 'done' status,3 total,400 created_at;CREATE TABLE order_items AS SELECT 3 id,'r1' order_id,'sample' note;CREATE TABLE order_attachments AS SELECT 4 id,3 order_item_id,'sample.png' name,'image/png' mime,X'012345' data;"
  );
  old.close();
  return name;
}
