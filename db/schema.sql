create table if not exists users (id text primary key, email text unique, diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
  city text not null, budget double precision not null check (budget > 0), allergens text[] not null, address text,
  lat double precision not null, lng double precision not null, salt text, pw text);
create table if not exists tokens (hash text primary key, user_id text not null references users on delete cascade);
create table if not exists carts (user_id text primary key references users on delete cascade, restaurant_id text not null, excl text[] not null);
create table if not exists cart_items (user_id text references carts on delete cascade, position int, dish_id text not null,
  quantity int not null check (quantity > 0), primary key (user_id, position));
create table if not exists confirmations (id text primary key, user_id text not null references users on delete cascade,
  cart_hash text not null, expires bigint not null, max_total double precision);
create table if not exists orders (id text primary key, user_id text not null references users on delete cascade, restaurant_id text not null,
  total int not null, eta_min int not null, placed bigint not null, cancelled bigint);
create table if not exists order_items (order_id text references orders on delete cascade, position int, dish_id text not null,
  name text not null, quantity int not null, price int not null, primary key (order_id, position));
create index if not exists tokens_user_idx on tokens(user_id);
create index if not exists confirmations_user_idx on confirmations(user_id);
create index if not exists orders_user_placed_idx on orders(user_id, placed desc);
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid='cart_items'::regclass and conname='cart_quantity_limit') then
    alter table cart_items add constraint cart_quantity_limit check(quantity <= 20) not valid;
  end if;
end $$;
