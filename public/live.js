// fetch supports bearer headers, unlike the native EventSource constructor.
export function subscribe(path, token, onEvent, failed) {
  const controller = new AbortController();
  const signal = controller.signal;
  async function read() {
    try {
      const res = await fetch("/api/" + path, {
        headers: {
          Authorization: "Bearer " + token,
          Accept: "text/event-stream",
        },
        signal,
      });
      if (!res.ok) {
        if (res.status < 500) {
          failed?.();
          return;
        }
        throw Error("Unavailable");
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const frames = buffer.split("\n\n");
        buffer = frames.pop();
        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (line && (await onEvent(JSON.parse(line.slice(6))))) {
            controller.abort();
            return;
          }
        }
      }
    } catch (e) {
      if (signal.aborted) return;
    }
    if (!signal.aborted)
      setTimeout(() => {
        if (!signal.aborted) read();
      }, 2000);
  }
  read();
  return () => controller.abort();
}
export function groups({ api, token, show, refresh, send }) {
  const $ = (id) => document.getElementById(id);
  const invite = location.hash.match(/^#join=([a-f0-9-]{72})$/)?.[1];
  const root = $("party");
  let group,
    stop,
    secret = sessionStorage.invite;
  const button = (title, act, cls = "") => {
    const b = document.createElement("button");
    b.textContent = title;
    b.className = cls;
    b.onclick = async () => {
      b.disabled = true;
      try {
        await act();
      } catch (e) {
        $("groupError").textContent = e.message;
      } finally {
        b.disabled = false;
      }
    };
    return b;
  };
  function reset() {
    stop?.();
    group = null;
    secret = null;
    delete sessionStorage.party;
    delete sessionStorage.invite;
    root.replaceChildren(button("Start a group order", create));
  }
  async function create() {
    const { restaurants } = await api("tools/search_restaurants", {});
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Group restaurant");
    for (const r of restaurants.sort((a, b) => a.min_price - b.min_price))
      select.add(
        new Option(
          r.name + " · " + r.cuisine + " · from ₹" + r.min_price,
          r.id,
        ),
      );
    if (!select.length) throw Error("No matching kitchens available.");
    root.replaceChildren(
      "Choose one kitchen for everyone. The group starts with an empty basket.",
      select,
      button(
        "Create invite",
        async () => {
          const g = await api("groups", { restaurant_id: select.value });
          sessionStorage.inviteRoom = g.id;
          sessionStorage.invite = secret = g.invite;
          watch(g);
        },
        "go",
      ),
      button("Back", reset),
    );
  }
  function watch(g) {
    stop?.();
    sessionStorage.party = g.id;
    render(g);
    if (g.state !== "open") return;
    stop = subscribe(
      "groups/" + g.id + "/events",
      token,
      async (event) => {
        if (group?.id !== g.id) return true;
        if (event.revision !== group.revision || event.state !== group.state) {
          const next = await api("groups/" + g.id);
          if (group?.id === g.id && next.revision >= group.revision)
            render(next);
        }
        return event.state !== "open";
      },
      () => {
        reset();
        $("groupError").textContent = "Group no longer available.";
      },
    );
  }
  function render(g) {
    group = g;
    $("groupError").textContent = "";
    if (g.state !== "open") {
      reset();
      show(
        g.state === "finalized"
          ? "The host moved the group basket to checkout. No order has been placed yet."
          : "Group " + g.state + ".",
      );
      return;
    }
    const path = "groups/" + g.id;
    const heading = document.createElement("strong");
    heading.textContent = g.restaurant + " · " + g.people + " joined";
    root.replaceChildren(heading);
    if (g.host && secret && sessionStorage.inviteRoom === g.id) {
      const box = document.createElement("input");
      box.readOnly = true;
      box.value = location.origin + location.pathname + "#join=" + secret;
      box.setAttribute("aria-label", "Private group invitation");
      box.onclick = () => box.select();
      root.append(
        box,
        button("Copy invite", async () => {
          try {
            await navigator.clipboard.writeText(box.value);
            $("groupError").textContent = "Invite copied.";
          } catch {
            box.select();
            $("groupError").textContent = "Select and copy the link above.";
          }
        }),
      );
    }
    const edit = async (dish_id, delta) => {
      const updated = await api(path + "/edit", { dish_id, delta });
      if (group?.id === g.id && updated.revision >= group.revision)
        render(updated);
    };
    for (const l of g.lines) {
      const p = document.createElement("p");
      p.textContent =
        (l.mine ? "You" : l.by) +
        " · " +
        l.quantity +
        " × " +
        l.name +
        " · ₹" +
        l.subtotal +
        " ";
      if (l.mine) {
        const b = button("−", () => edit(l.dish_id, -1));
        b.setAttribute("aria-label", "Remove one " + l.name);
        p.append(b);
      }
      root.append(p);
    }
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Group dish");
    for (const d of g.menu
      .filter((d) => d.price <= g.available)
      .sort((a, b) => a.price - b.price)) {
      select.add(new Option(d.name + " · ₹" + d.price + " · " + d.id, d.id));
    }
    const total = document.createElement("strong");
    total.textContent = "Group total ₹" + g.total;
    root.append(total);
    if (select.length) {
      const info = document.createElement("small");
      select.onchange = () => {
        const d = g.menu.find((d) => d.id === select.value);
        info.textContent =
          "Spice " +
          d.spice_level +
          "/5 · Allergens: " +
          (d.allergens.join(", ") || "none listed");
      };
      select.onchange();
      root.append(
        select,
        info,
        button("Add my dish", () => edit(select.value, 1), "go"),
      );
    } else root.append("No more dishes fit the remaining budget.");
    if (g.host && g.lines.length)
      root.append(
        button("Review group order", async () => {
          if (
            !confirm(
              "Close this group and replace your personal cart with the shared basket for ₹" +
                g.total +
                "? You’ll still need to confirm checkout.",
            )
          )
            return;
          await api(path + "/finish", { revision: g.revision });
          reset();
          await refresh();
          await send("preview");
        }),
      );
    root.append(
      button(g.host ? "Close group" : "Leave group", async () => {
        if (
          !confirm(
            g.host
              ? "Close the group without ordering?"
              : "Leave and remove your picks?",
          )
        )
          return;
        await api(path + (g.host ? "/close" : "/leave"), {});
        reset();
      }),
    );
    const note = document.createElement("small");
    note.textContent =
      "Private link · expires " +
      new Date(g.expires).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }) +
      ". Only the host checks out.";
    root.append(note);
  }
  function joinPrompt(code) {
    root.replaceChildren(
      "Join this shared basket? Your selections are visible to members. Your personal cart stays private.",
      button(
        "Join group",
        async () => {
          const g = await api("groups/join", { invite: code });
          history.replaceState(null, "", location.pathname);
          if (!g.host) {
            delete sessionStorage.invite;
            secret = null;
          }
          watch(g);
        },
        "go",
      ),
      button("Decline", () => {
        history.replaceState(null, "", location.pathname);
        reset();
      }),
    );
    root.scrollIntoView({ block: "nearest" });
  }
  if (invite) joinPrompt(invite);
  else if (sessionStorage.party)
    api("groups/" + sessionStorage.party)
      .then(watch)
      .catch(reset);
  else reset();
  window.addEventListener("hashchange", () => {
    if (location.hash.startsWith("#join=")) location.reload();
  });
}
