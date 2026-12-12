"""Streamlit workspace backed by the shared Ledgerline API."""

import csv
import io
import json
import os
from subprocess import SubprocessError

import requests
import streamlit as st
from streamlit.errors import StreamlitSecretNotFoundError

from streamlit_backend import ApiError, LedgerApi, SETTINGS


KINDS = {
    "text": "Text", "number": "Number", "date": "Date",
    "select": "Single select", "relation": "Linked record", "formula": "Formula",
}

st.set_page_config(page_title="Spreadsheet-Based Collaborative Database Platform", layout="wide")


@st.cache_resource(show_spinner="Starting the database API…", validate=lambda api: api.process.poll() is None)
def connect(config):
    return LedgerApi(dict(config))


def settings():
    try:
        secrets = st.secrets.to_dict()
    except StreamlitSecretNotFoundError:
        secrets = {}
    result = []
    for key in SETTINGS:
        value = secrets.get(key) or os.environ.get(key)
        if value:
            result.append((key, str(value) if key == "LEDGER_OWNER_PASSWORD" else str(value).strip()))
    return tuple(result)


def call(api, path, method="GET", body=None):
    return api.json(path, method, body, st.session_state.get("ledger_cookie"))


def clear_session():
    for key in ("ledger_cookie", "ledger_snapshot", "ledger_notice"):
        st.session_state.pop(key, None)


def sign_in(api):
    with st.form("sign_in", clear_on_submit=True):
        email = st.text_input("Email", max_chars=254)
        password = st.text_input("Password", type="password", max_chars=128)
        if st.form_submit_button("Sign in", type="primary"):
            try:
                st.session_state.ledger_cookie = api.login("/login", {"email": email, "password": password})
            except ApiError as error:
                st.error(str(error))
            else:
                st.rerun()


def record_name(table, row):
    return str(row["cells"].get(table["columns"][0]["id"]) or "Untitled record")


def values(snapshot, table, row, tables):
    output = {}
    for column in table["columns"]:
        identifier = column["id"]
        value = row["cells"].get(identifier)
        if column["kind"] == "formula":
            key = f'{table["id"]}/{row["id"]}/{identifier}'
            value = "#ERROR" if key in snapshot["errors"] else snapshot["computed"].get(key)
        if column["kind"] == "relation" and value:
            target = tables[column["target"]]
            linked = next((r for r in target["rows"] if r["id"] == value), None)
            value = record_name(target, linked) if linked else None
        output[column["name"]] = value
    return output


def export_csv(columns, rows):
    def safe(value):
        if isinstance(value, str) and (value.lstrip().startswith(("=", "+", "-", "@")) or
                                       value.startswith(("\t", "\r", "\n"))):
            return "'" + value
        return value

    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(safe(name) for name in columns)
    writer.writerows([safe(row.get(name)) for name in columns] for row in rows)
    return buffer.getvalue().encode("utf-8-sig")


def save(api, snapshot, change):
    try:
        st.session_state.ledger_snapshot = call(api, "/changes", "POST", {
            "revision": snapshot["revision"], "change": change,
        })
    except ApiError as error:
        st.error(str(error))
    else:
        st.session_state.ledger_notice = "Workspace saved."
        st.rerun()


def field(column, tables, value=None, prefix="cell"):
    kind, name = column["kind"], column["name"]
    key = f'{prefix}_{column["id"]}'
    if kind == "select":
        options = [None, *column["options"]]
        return st.selectbox(name, options, index=options.index(value) if value in options else 0,
                            format_func=lambda option: option or "Empty", key=key)
    if kind == "number":
        return st.number_input(name, value=float(value) if value is not None else None,
                               min_value=-1e12, max_value=1e12, key=key)
    if kind == "relation":
        target = tables[column["target"]]
        labels = {row["id"]: record_name(target, row) for row in target["rows"]}
        options = [None, *labels]
        return st.selectbox(name, options, index=options.index(value) if value in options else 0,
                            format_func=lambda option: labels.get(option, "Empty"), key=key)
    return st.text_input(name, value=value or "", max_chars=10 if kind == "date" else 1000,
                         placeholder="YYYY-MM-DD" if kind == "date" else None, key=key) or None


def edit_records(api, snapshot, table, tables):
    editable = {col["id"]: col for col in table["columns"] if col["kind"] != "formula"}
    base = {"tableId": table["id"]}
    with st.expander("Add a record"):
        with st.form(f'add_record_{table["id"]}', clear_on_submit=True):
            cells = {col["id"]: field(col, tables, prefix=f'new_{table["id"]}') for col in editable.values()}
            if st.form_submit_button("Add record", type="primary"):
                save(api, snapshot, {**base, "type": "row.add", "cells": cells})
    if not table["rows"]:
        return
    with st.expander("Edit or delete a record"):
        rows = {row["id"]: row for row in table["rows"]}
        row_id = st.selectbox("Record", list(rows), format_func=lambda key: record_name(table, rows[key]),
                              key=f'edit_record_{table["id"]}')
        column_id = st.selectbox("Field to edit", list(editable), format_func=lambda key: editable[key]["name"],
                                 key=f'edit_field_{table["id"]}')
        with st.form(f"edit_{row_id}_{column_id}_{snapshot['revision']}"):
            value = field(editable[column_id], tables, rows[row_id]["cells"].get(column_id),
                          prefix=f"edit_{row_id}_{snapshot['revision']}")
            if st.form_submit_button("Save cell"):
                save(api, snapshot, {**base, "type": "cell", "rowId": row_id, "columnId": column_id, "value": value})
        with st.form(f"delete_{row_id}"):
            confirmed = st.checkbox("Confirm deletion of this record")
            if st.form_submit_button("Delete record") and confirmed:
                save(api, snapshot, {**base, "type": "row.delete", "rowId": row_id})


def add_table(api, snapshot):
    with st.expander("Add a table"):
        with st.form("new_table", clear_on_submit=True):
            name = st.text_input("Table name", max_chars=80)
            description = st.text_input("Description", max_chars=200)
            if st.form_submit_button("Create table"):
                save(api, snapshot, {"type": "table.add", "name": name, "description": description})


def add_column(api, snapshot, table, tables):
    with st.expander("Add a field"):
        kind = st.selectbox("Field type", list(KINDS), format_func=KINDS.get)
        with st.form(f'add_column_{table["id"]}_{kind}', clear_on_submit=True):
            change = {"type": "column.add", "tableId": table["id"], "kind": kind}
            change["name"] = st.text_input("Field name", max_chars=80)
            if kind == "select":
                options = st.text_input("Options separated by commas")
                change["options"] = [item.strip() for item in options.split(",")]
            if kind == "relation":
                change["target"] = st.selectbox("Linked table", list(tables), format_func=lambda key: tables[key]["name"])
            if kind == "formula":
                change["formula"] = st.text_input("Formula", placeholder="=ROUND([Budget] * 0.1, 2)", max_chars=500)
            if st.form_submit_button("Add field"):
                save(api, snapshot, change)


def grid(api, snapshot, tables, editable):
    selected = st.selectbox("Table", list(tables), format_func=lambda key: tables[key]["name"])
    table = tables[selected]
    st.subheader(table["name"])
    if table["description"]:
        st.caption(table["description"])
    search = st.text_input("Search records", max_chars=150, placeholder="Search visible values").casefold()
    rows = [values(snapshot, table, row, tables) for row in table["rows"]]
    if search:
        rows = [row for row in rows if any(search in str(value).casefold() for value in row.values() if value is not None)]
    st.caption(f'{len(rows)} of {len(table["rows"])} records · {len(table["columns"])} fields')
    if rows:
        st.dataframe(rows, hide_index=True, width="stretch")
    else:
        st.info("No records to display.")
    columns = [column["name"] for column in table["columns"]]
    st.download_button("Download CSV", export_csv(columns, rows), "records.csv", "text/csv")
    if editable:
        edit_records(api, snapshot, table, tables)
        add_column(api, snapshot, table, tables)
        add_table(api, snapshot)


def relationships(tables):
    for table in tables.values():
        for column in table["columns"]:
            if column["kind"] == "relation":
                target = tables[column["target"]]
                count = sum(row["cells"].get(column["id"]) is not None for row in table["rows"])
                st.write(f'{table["name"]} / {column["name"]} → {target["name"]} · {count} linked records')


def formulas(api, snapshot, tables, editable):
    fields = {f'{table["id"]}/{column["id"]}': (table, column)
              for table in tables.values() for column in table["columns"]}

    def name(key):
        table, column = fields[key]
        return f'{table["name"]} / {column["name"]}'

    options = [key for key, (_, column) in fields.items() if column["kind"] == "formula"]
    if not options:
        st.info("There are no formula fields yet.")
        return
    key = st.selectbox("Formula field", options, format_func=name)
    table, column = fields[key]
    st.code(column["formula"], language=None)
    dependencies = [f'{name(edge["from"])} → {name(edge["to"])}'
                    for edge in snapshot["edges"] if key in (edge["from"], edge["to"])]
    if dependencies:
        st.text("\n".join(dependencies))
    if not editable:
        return
    draft = f"formula_{key}_{snapshot['revision']}"
    if api.config["assistant"]:
        prompt = st.text_input("Ask NVIDIA Nemotron", max_chars=600)
        if st.button("Suggest formula", disabled=not prompt.strip()):
            preview, text = st.empty(), ""
            try:
                with api.request("/assistant", "POST", {"tableId": table["id"], "prompt": prompt},
                                 st.session_state.ledger_cookie, stream=True) as response:
                    for line in response.iter_lines():
                        if not line:
                            continue
                        event = json.loads(line)
                        if "error" in event:
                            raise ApiError(502, event["error"])
                        if event.get("done"):
                            st.session_state[draft] = text.strip()
                            break
                        text += event.get("chunk", "")
                        preview.code(text, language=None)
                    else:
                        raise ApiError(502, "The formula stream ended early.")
            except ApiError as error:
                st.error(str(error))
            except (requests.RequestException, ValueError):
                st.error("The formula stream ended unexpectedly. Try again.")
    with st.form(f"formula_edit_{key}"):
        expression = st.text_input("Edit formula", value=column["formula"], max_chars=500, key=draft)
        if st.form_submit_button("Save formula"):
            save(api, snapshot, {"type": "formula.update", "tableId": table["id"],
                                 "columnId": column["id"], "formula": expression})


def members(api, user):
    people = call(api, "/members")
    st.dataframe([{"Name": person["name"], "Email": person["email"], "Role": person["role"].title()}
                  for person in people], hide_index=True, width="stretch")
    if user["role"] != "owner":
        return
    with st.form("new_member", clear_on_submit=True):
        account = {
            "name": st.text_input("Member name", max_chars=80),
            "email": st.text_input("Member email", max_chars=254),
            "password": st.text_input("Initial password", type="password", max_chars=128),
            "role": st.selectbox("Role", ["viewer", "editor"], format_func=str.title),
        }
        if st.form_submit_button("Add member"):
            call(api, "/members", "POST", account)
            st.rerun()
    people = {person["id"]: person for person in people if person["role"] != "owner"}
    if not people:
        return
    target = st.selectbox("Manage member", list(people), format_func=lambda key: people[key]["email"])
    with st.form(f"member_role_{target}"):
        role = st.selectbox("New role", ["viewer", "editor"], index=int(people[target]["role"] == "editor"),
                            format_func=str.title)
        if st.form_submit_button("Update role"):
            call(api, f"/members/{target}", "PATCH", {"role": role})
            st.rerun()
    with st.form(f"remove_member_{target}"):
        confirmed = st.checkbox("Confirm member removal")
        if st.form_submit_button("Remove member") and confirmed:
            call(api, f"/members/{target}", "DELETE")
            st.rerun()


def account(api):
    with st.form("change_password", clear_on_submit=True):
        current = st.text_input("Current password", type="password", max_chars=128)
        new = st.text_input("New password", type="password", max_chars=128)
        if st.form_submit_button("Change password"):
            call(api, "/password", "POST", {"currentPassword": current, "password": new})
            clear_session()
            st.rerun()


def main():
    st.title("Spreadsheet-Based Collaborative Database Platform")
    try:
        api = connect(settings())
    except (OSError, SubprocessError, RuntimeError, ApiError):
        st.error("The workspace could not start. Check the deployment logs and workspace secrets.")
        return

    demo = api.config["demo"]
    user = None
    st.sidebar.header(api.config["workspaceName"])
    if demo:
        st.sidebar.info("Read-only sample workspace")
        snapshot = api.preview()
    else:
        if not st.session_state.get("ledger_cookie"):
            sign_in(api)
            return
        user = call(api, "/me")
        st.sidebar.caption(f'{user["name"]} · {user["role"].title()}')
        if st.sidebar.button("Sign out"):
            call(api, "/logout", "POST")
            clear_session()
            st.rerun()
        if st.sidebar.button("Refresh data") or "ledger_snapshot" not in st.session_state:
            st.session_state.ledger_snapshot = call(api, "/workbook")
        snapshot = st.session_state.ledger_snapshot

    editable = bool(user and user["role"] in ("owner", "editor"))
    sections = ["Records", "Relationships", "Formulas"]
    if user:
        sections.extend(["Activity", "Members", "Account"])
    page = st.sidebar.radio("Workspace", sections)
    if notice := st.session_state.pop("ledger_notice", None):
        st.success(notice)
    tables = {table["id"]: table for table in snapshot["tables"]}
    if page == "Records":
        grid(api, snapshot, tables, editable)
    elif page == "Relationships":
        relationships(tables)
    elif page == "Formulas":
        formulas(api, snapshot, tables, editable)
    elif page == "Activity":
        activity = call(api, "/activity")
        if activity:
            st.dataframe(activity, hide_index=True, width="stretch")
        else:
            st.info("Workspace edits will appear here.")
    elif page == "Members":
        members(api, user)
    else:
        account(api)


try:
    main()
except ApiError as error:
    if error.status == 401 and st.session_state.get("ledger_cookie"):
        clear_session()
        st.rerun()
    st.error(str(error))
