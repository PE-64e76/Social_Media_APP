// Runs the built API against a real MongoDB. Redis is real when TEST_REDIS_URI is set (as in CI), otherwise a small in-memory copy.
// Email, S3, Firebase and Google are replaced, so nothing leaves the machine.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { Readable } from "node:stream";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { S3Client } from "@aws-sdk/client-s3";
import { OAuth2Client } from "google-auth-library";
import { io } from "socket.io-client";

const DB_URI = process.env.TEST_DB_URI || "mongodb://127.0.0.1:27017/social_media_test";
if (!/_test$/.test(DB_URI)) throw new Error("TEST_DB_URI must name a database ending in _test, the tests drop it");
Object.assign(process.env, {
    NODE_ENV: "test", DB_URI, REDIS_URI: process.env.TEST_REDIS_URI ?? "redis://unused", ORIGINS: "http://client.test", APPLICATION_NAME: "App",
    SALT_ROUND: "4", ENC_SECRET_KEY: "k".repeat(32), APP_EMAIL: "app@example.com", APP_EMAIL_PASSWORD: "x",
    USER_ACCESS_TOKEN_SECRET_KEY: "user", USER_REFRESH_TOKEN_SECRET_KEY: "user-refresh", SYSTEM_ACCESS_TOKEN_SECRET_KEY: "system", SYSTEM_REFRESH_TOKEN_SECRET_KEY: "system-refresh",
    ACCESS_TOKEN_EXPIRES_IN: "3600", REFRESH_TOKEN_EXPIRES_IN: "86400", AWS_REGION: "eu-west-1", AWS_BUCKET_NAME: "bucket", AWS_ACCESS_KEY_ID: "id", AWS_SECRET_ACCESS_KEY: "key", AWS_EXPIRES_IN: "120",
});

// Loaded with require, like the built code does: import would give a second copy, and the real one would connect to Gmail.
const mails = [];
const nodemailer = createRequire(import.meta.url)("nodemailer");
const createTransport = () => ({ sendMail: async (mail) => { mails.push(mail); } });
for (const target of [nodemailer, nodemailer.default]) if (target) target.createTransport = createTransport;

const bucket = new Map();
S3Client.prototype.send = async ({ constructor, input }) => {
    switch (constructor.name) {
        case "PutObjectCommand": bucket.set(input.Key, input); return {};
        case "DeleteObjectsCommand": input.Delete.Objects.forEach(({ Key }) => bucket.delete(Key)); return {};
        case "ListObjectsV2Command": return { Contents: [...bucket.keys()].filter((Key) => Key.startsWith(input.Prefix)).map((Key) => ({ Key })) };
        case "GetObjectCommand":
            if (!bucket.has(input.Key)) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
            return { Body: Readable.from(bucket.get(input.Key).Body), ContentType: bucket.get(input.Key).ContentType };
        default: throw new Error(`Unexpected ${constructor.name}`);
    }
};

const { startServer } = (await import("../dist/app.bootstrap.js")).default;
const { UserModel, PostModel, CommentModel, ChatModel, StoryModel } = (await import("../dist/DB/model/index.js")).default;
const { redisService } = (await import("../dist/common/services/index.js")).default;
const { realtimeGateway } = (await import("../dist/modules/index.js")).default;
const { connectDB } = (await import("../dist/DB/connection.db.js")).default;

if (!process.env.TEST_REDIS_URI) {
    const store = new Map();
    const live = (key) => {
        if (store.get(key)?.end <= Date.now()) store.delete(key);
        return store.get(key);
    };
    const members = (key) => live(key)?.value ?? new Set();
    Object.assign(redisService.client, {
        connect: async () => { },
        close: async () => { },
        set: async (key, value, { EX, NX } = {}) => {
            if (NX && live(key)) return null;
            store.set(key, { value, end: EX ? Date.now() + EX * 1000 : Infinity });
            return "OK";
        },
        get: async (key) => live(key)?.value ?? null,
        ttl: async (key) => (live(key) ? Math.ceil((store.get(key).end - Date.now()) / 1000) : -2),
        del: async (key) => Number(store.delete(key)),
        incr: async (key) => {
            const entry = live(key) ?? { value: "0", end: Infinity };
            entry.value = String(Number(entry.value) + 1);
            store.set(key, entry);
            return Number(entry.value);
        },
        expire: async (key, seconds) => { store.get(key).end = Date.now() + seconds * 1000; return 1; },
        sAdd: async (key, value) => { store.set(key, { value: members(key).add(value), end: Infinity }); return 1; },
        sRem: async (key, value) => Number(members(key).delete(value)),
        sMembers: async (key) => [...members(key)],
    });
}

let server, url;
const password = "Password!123";
const call = async (method, path, body, token) => {
    const isForm = body instanceof FormData;
    const res = await fetch(url + path, {
        method,
        headers: { ...(!isForm && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
        body: isForm ? body : body && JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
};
const gql = (query, token) => call("POST", "/graphql", { query }, token);
const waitFor = async (check) => {
    for (let i = 0; i < 100; i++) {
        const found = await check();
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("Timed out");
};
const codeFor = async (email, subject) => (await waitFor(() => mails.findLast((mail) => mail.to === email && mail.subject === subject))).html.match(/>(\d{6})</)[1];
const wrongCode = (code) => (code === "111111" ? "222222" : "111111");
const signup = (email) => call("POST", "/auth/signup", { username: "Test User", email, password, confirmPassword: password, phone: "01012345678" });
const login = (email, pass = password) => call("POST", "/auth/login", { email, password: pass });
const newUser = async (role) => {
    const email = `${randomUUID()}@example.com`;
    const { data } = await signup(email);
    await UserModel.updateOne({ _id: data._id }, { confirmEmail: new Date(), ...(role && { role }) });
    return { email, id: data._id, ...(await login(email)).data };
};
const befriend = async (one, two) => {
    await call("POST", `/user/${two.id}/friend`, undefined, one.access_token);
    await call("POST", `/user/${one.id}/friend`, undefined, two.access_token);
};
const newPost = async (user, body = {}) => (await call("POST", "/post", { content: "hello", ...body }, user.access_token)).data;
const connect = async (user) => {
    const socket = io(url, { auth: { authorization: user.access_token }, reconnection: false });
    socket.events = [];
    socket.onAny((name, data) => socket.events.push({ name, data }));
    socket.next = (name) => waitFor(() => socket.events.find((event) => event.name === name)?.data);
    await new Promise((resolve, reject) => { socket.on("connect", resolve); socket.on("connect_error", reject); });
    return socket;
};
const images = (count, name = "photo.png", type = "image/png") => {
    const form = new FormData();
    for (let i = 0; i < count; i++) form.append("attachments", new Blob(["image"], { type }), name);
    return form;
};
const noSecrets = (value) => assert.doesNotMatch(JSON.stringify(value), /"password"|\$2[aby]\$|changeCredentialsTime/);

before(async () => {
    await connectDB();
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
    await redisService.connect();
    server = await startServer(0);
    url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
    await realtimeGateway.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await redisService.disconnect();
});

test("signup, confirm and login, without returning the password", async () => {
    const email = `${randomUUID()}@example.com`;
    const created = await signup(email.toUpperCase());
    assert.equal(created.status, 201);
    noSecrets(created);
    assert.equal((await login(email)).status, 404);
    assert.equal((await call("PATCH", "/auth/confirm-email", { email, otp: await codeFor(email, "Confirm_Email") })).status, 200);
    const { status, data } = await login(email);
    assert.equal(status, 200);
    const profile = await call("GET", "/user", undefined, data.access_token);
    assert.equal(profile.data.user.phone, "01012345678");
    noSecrets(profile);
});

test("parallel signups with one email create one account", async () => {
    const email = `${randomUUID()}@example.com`;
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => signup(email)))).map(({ status }) => status).sort();
    assert.deepEqual(statuses, [201, 409, 409, 409, 409, 409]);
});

test("a reset code stops after 5 wrong tries, and the request does not reveal accounts", async () => {
    const { email } = await newUser();
    const unknown = await call("POST", "/auth/request-forget-password-code", { email: "nobody@example.com" });
    const known = await call("POST", "/auth/request-forget-password-code", { email });
    assert.deepEqual(unknown, known);
    const code = await codeFor(email, "ForgotPassword");
    await Promise.all(Array.from({ length: 5 }, () => call("PATCH", "/auth/verify-forget-password-code", { email, otp: wrongCode(code) })));
    assert.notEqual((await call("PATCH", "/auth/reset-forget-password-code", { email, otp: code, password: "Changed!123" })).status, 200);
    assert.equal((await login(email)).status, 200);
});

test("after a reset only the new password and new sessions work", async () => {
    const user = await newUser();
    await call("POST", "/auth/request-forget-password-code", { email: user.email });
    const body = { email: user.email, otp: await codeFor(user.email, "ForgotPassword"), password: "Changed!123" };
    assert.equal((await call("PATCH", "/auth/reset-forget-password-code", body)).status, 200);
    assert.equal((await call("PATCH", "/auth/reset-forget-password-code", body)).status, 404);
    assert.equal((await login(user.email, "Changed!123")).status, 200);
    assert.equal((await login(user.email)).status, 404);
    assert.equal((await call("GET", "/user", undefined, user.access_token)).status, 401);
});

test("changing the password keeps the user in with the new tokens", async () => {
    const user = await newUser();
    const { status, data } = await call("PATCH", "/user/password", { oldPassword: password, password: "Changed!123", confirmPassword: "Changed!123" }, user.access_token);
    assert.equal(status, 200);
    assert.equal((await call("GET", "/user", undefined, data.access_token)).status, 200);
    assert.equal((await call("GET", "/user", undefined, user.access_token)).status, 401);
    assert.equal((await login(user.email, "Changed!123")).status, 200);
});

test("tokens: forged, wrong type and logged out are refused, refresh works once", async () => {
    const user = await newUser();
    assert.equal((await call("GET", "/user", undefined, `${user.access_token.slice(0, -4)}abcd`)).status, 401);
    assert.equal((await call("GET", "/user", undefined, "garbage")).status, 401);
    assert.equal((await call("GET", "/user", undefined, user.refresh_token)).status, 401);
    assert.equal((await call("POST", "/user/rotate-token", undefined, user.refresh_token)).status, 409);

    const { exp, ...claims } = jwt.decode(user.refresh_token);
    const old = jwt.sign({ ...claims, jti: randomUUID(), iat: claims.iat - 3600, exp }, "user-refresh");
    const results = await Promise.all([1, 2, 3].map(() => call("POST", "/user/rotate-token", undefined, old)));
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 401, 401]);

    assert.equal((await call("POST", "/user/logout", undefined, user.access_token)).status, 201);
    assert.equal((await call("GET", "/user", undefined, user.access_token)).status, 401);
    const again = (await login(user.email)).data;
    assert.equal((await call("POST", "/user/logout", { flag: 0 }, again.access_token)).status, 200);
    assert.equal((await call("GET", "/user", undefined, again.access_token)).status, 401);
});

test("Google: first time creates the account, then logs in", async () => {
    const verify = OAuth2Client.prototype.verifyIdToken;
    const email = `${randomUUID()}@gmail.com`;
    OAuth2Client.prototype.verifyIdToken = async ({ idToken }) => {
        if (idToken !== "good") throw new Error("bad token");
        return { getPayload: () => ({ email, email_verified: true, given_name: "Mona" }) };
    };
    try {
        assert.equal((await call("POST", "/auth/signup/gmail", { idToken: "good" })).status, 201);
        const { status, data } = await call("POST", "/auth/signup/gmail", { idToken: "good" });
        assert.equal(status, 200);
        assert.equal((await call("GET", "/user", undefined, data.access_token)).data.user.username, "Mona");
        assert.equal((await call("POST", "/auth/signup/gmail", { idToken: "bad" })).status, 401);
        assert.equal((await call("POST", "/auth/signup/gmail")).status, 400);
    } finally {
        OAuth2Client.prototype.verifyIdToken = verify;
    }
});

test("friends: request, accept, remove", async () => {
    const [one, two] = [await newUser(), await newUser()];
    const names = async (user, field) => (await call("GET", "/user", undefined, user.access_token)).data.user[field].map(({ _id }) => _id);
    assert.equal((await call("POST", `/user/${two.id}/friend`, undefined, one.access_token)).data.status, "requested");
    assert.deepEqual(await names(two, "friendRequests"), [one.id]);
    assert.deepEqual(await names(one, "friends"), []);
    assert.equal((await call("POST", `/user/${one.id}/friend`, undefined, two.access_token)).data.status, "friends");
    assert.deepEqual([await names(one, "friends"), await names(two, "friends"), await names(two, "friendRequests")], [[two.id], [one.id], []]);
    assert.equal((await call("POST", `/user/${two.id}/friend`, undefined, one.access_token)).status, 409);
    assert.equal((await call("POST", `/user/${one.id}/friend`, undefined, one.access_token)).status, 400);
    await call("DELETE", `/user/${two.id}/friend`, undefined, one.access_token);
    assert.deepEqual([await names(one, "friends"), await names(two, "friends")], [[], []]);
});

test("posts are only seen by who may see them, and show no private data", async () => {
    const [owner, friend, stranger] = [await newUser(), await newUser(), await newUser()];
    await befriend(owner, friend);
    await newPost(owner, { content: "public" });
    await newPost(owner, { content: "friends", availability: 1 });
    const secret = await newPost(owner, { content: "secret", availability: 2 });
    const seen = async (path, user) => {
        const result = await call("GET", path, undefined, user.access_token);
        noSecrets(result);
        assert.doesNotMatch(JSON.stringify(result), /@example\.com|"phone"/);
        return result.data.docs.map(({ content }) => content).sort();
    };
    assert.deepEqual(await seen(`/post/feed`, friend), ["friends", "public"]);
    assert.deepEqual(await seen(`/post/profile/${owner.id}`, friend), ["friends", "public"]);
    assert.deepEqual(await seen(`/post/profile/${owner.id}`, stranger), ["public"]);
    assert.deepEqual(await seen(`/post/feed`, owner), ["friends", "public", "secret"]);

    const { data: comment } = await call("POST", `/post/${secret._id}/comment`, { content: "note" }, owner.access_token);
    assert.equal((await call("PATCH", `/post/${secret._id}/comment/${comment._id}/react`, { react: 1 }, stranger.access_token)).status, 404);
    assert.equal((await call("POST", `/post/${secret._id}/comment`, { content: "hi" }, stranger.access_token)).status, 404);
});

test("reactions reach the owner, and one user has one reaction", async () => {
    const [owner, fan] = [await newUser(), await newUser()];
    const post = await newPost(owner);
    const socket = await connect(owner);
    assert.equal((await call("PATCH", `/post/${post._id}/react`, { react: 0 }, fan.access_token)).status, 201);
    const { data } = await call("PATCH", `/post/${post._id}/react`, { react: 1 }, fan.access_token);
    assert.deepEqual(data.reactions.map(({ type }) => type), [1]);
    assert.equal((await socket.next("likePost")).userId, fan.id);
    assert.equal((await call("PATCH", `/post/${post._id}/react`, { react: 9 }, fan.access_token)).status, 400);
    socket.close();
});

test("editing a post: text starting with $, availability, and only its own files", async () => {
    const [owner, other] = [await newUser(), await newUser()];
    const form = images(2);
    form.append("content", "with files");
    const { data: post } = await call("POST", "/post", form, owner.access_token);
    const { data: cover } = await call("PATCH", "/user/profile-cover-images", images(1), other.access_token);
    const [stolen] = cover.profileCoverPictures;
    const { data } = await call("PATCH", `/post/${post._id}`, { content: "$folderId", availability: 2, removeFiles: [post.attachments[0], stolen] }, owner.access_token);
    assert.equal(data.content, "$folderId");
    assert.equal(data.availability, 2);
    assert.deepEqual(data.attachments, [post.attachments[1]]);
    assert.ok(bucket.has(stolen));
    assert.ok(!bucket.has(post.attachments[0]));
    assert.equal((await call("PATCH", `/post/${post._id}`, { availability: 0 }, owner.access_token)).data.availability, 0);
    const fake = { fieldname: "attachments", originalname: "a.png", encoding: "7bit", mimetype: "image/png", buffer: "x", size: 1 };
    const files = bucket.size;
    await call("PATCH", `/post/${post._id}`, { content: "x", files: [fake] }, owner.access_token);
    assert.equal(bucket.size, files);
});

test("bad input gets 400 and errors show no internals", async () => {
    const user = await newUser();
    const token = user.access_token;
    for (const [method, path, body] of [
        ["POST", "/post", { content: "x", tags: ["abcdefghijkl"] }], ["POST", "/post", { content: "x", availability: 9 }], ["GET", "/post?size=100000"], ["GET", "/post?page=0"],
        ["GET", "/chat"], ["GET", "/chat/group/abc"], ["POST", "/chat/group", { group: "g", participantsIds: "abc" }], ["POST", "/chat/attachments", { sendTo: user.id }],
        ["PATCH", "/user/profile-image", { ContentType: "text/html", Originalname: "a.html" }], ["PATCH", "/user/profile", { username: "single" }], ["DELETE", "/user?force=maybe"],
    ]) {
        const result = await call(method, path, body, token);
        assert.equal(result.status, 400, `${method} ${path}`);
        assert.equal(result.stack, undefined);
    }
    assert.equal((await call("GET", `/post?search=${encodeURIComponent("(a+)+$[")}`, undefined, token)).status, 200);
});

test("delete, restore, and force=false is not forever", async () => {
    const user = await newUser();
    const { _id } = await newPost(user);
    const { data: comment } = await call("POST", `/post/${_id}/comment`, { content: "hi" }, user.access_token);
    assert.equal((await call("DELETE", `/post/${_id}?force=false`, undefined, user.access_token)).status, 200);
    assert.equal((await call("PATCH", `/post/${_id}/restore`, undefined, user.access_token)).status, 200);
    assert.equal((await call("DELETE", `/post/${_id}/comment/${comment._id}`, undefined, user.access_token)).status, 200);
    assert.equal((await call("PATCH", `/post/${_id}/comment/${comment._id}/restore`, undefined, user.access_token)).status, 200);
    assert.equal((await call("DELETE", `/post/${_id}?force=true`, undefined, user.access_token)).status, 200);
    assert.equal(await PostModel.collection.countDocuments({ _id: new mongoose.Types.ObjectId(_id) }), 0);
    assert.equal(await CommentModel.collection.countDocuments({ _id: new mongoose.Types.ObjectId(comment._id) }), 0);
});

test("comments and replies are listed under their own parent", async () => {
    const user = await newUser();
    const post = await newPost(user);
    const base = `/post/${post._id}/comment`;
    const [first] = [(await call("POST", base, { content: "one" }, user.access_token)).data, (await call("POST", base, { content: "two" }, user.access_token)).data];
    for (const content of ["r1", "r2"]) assert.equal((await call("POST", `${base}/${first._id}/replay`, { content }, user.access_token)).status, 201);
    const { data } = await call("GET", base, undefined, user.access_token);
    assert.deepEqual(data.docs.map(({ content, replay }) => [content, replay.map((reply) => reply.content)]), [["one", ["r1", "r2"]], ["two", []]]);
    const listed = (await call("GET", `/post/profile/${user.id}`, undefined, user.access_token)).data.docs[0];
    assert.deepEqual(listed.comments.map(({ content }) => content), ["one", "two"]);
});

test("restoring an account brings back only what was deleted with it", async () => {
    const [user, admin] = [await newUser(), await newUser(1)];
    const [kept, removed] = [await newPost(user, { content: "kept" }), await newPost(user, { content: "removed" })];
    await call("DELETE", `/post/${removed._id}`, undefined, user.access_token);
    await call("POST", `/post/${kept._id}/comment`, { content: "hi" }, user.access_token);
    assert.equal((await call("DELETE", "/user", undefined, user.access_token)).status, 200);
    assert.equal((await call("GET", "/user", undefined, user.access_token)).status, 401);
    assert.equal((await call("GET", `/post/${kept._id}/comment`, undefined, admin.access_token)).status, 404);
    assert.equal((await call("PATCH", `/user/${user.id}/restore`, undefined, (await newUser()).access_token)).status, 403);
    assert.equal((await call("PATCH", `/user/${user.id}/restore`, undefined, admin.access_token)).status, 200);
    const { data } = await call("GET", `/post/profile/${user.id}`, undefined, admin.access_token);
    assert.deepEqual(data.docs.map(({ content }) => content), ["kept"]);
    assert.equal((await call("GET", `/post/${kept._id}/comment`, undefined, admin.access_token)).data.docs.length, 1);
});

test("deleting an account forever removes its data and files", async () => {
    const [user, friend] = [await newUser(), await newUser()];
    await befriend(user, friend);
    await call("PATCH", "/user/profile-cover-images", images(2), user.access_token);
    await call("POST", "/post", images(1), user.access_token);
    await call("POST", "/story", images(1), user.access_token);
    const before = bucket.size;
    assert.equal((await call("DELETE", "/user?force=true", undefined, user.access_token)).status, 200);
    assert.equal(bucket.size, before - 4);
    assert.equal(await PostModel.countDocuments({ createdBy: user.id }), 0);
    assert.equal(await StoryModel.countDocuments({ createdBy: user.id }), 0);
    assert.deepEqual((await UserModel.findById(friend.id)).friends.length, 0);
});

test("stories are for friends", async () => {
    const [owner, friend, stranger] = [await newUser(), await newUser(), await newUser()];
    await befriend(owner, friend);
    const { data: story } = await call("POST", "/story", { content: "today" }, owner.access_token);
    noSecrets(story);
    assert.equal((await call("PATCH", `/story/${story._id}/view`, undefined, stranger.access_token)).status, 403);
    assert.equal((await call("GET", `/story/${story._id}`, undefined, stranger.access_token)).status, 403);
    assert.equal((await call("PATCH", `/story/${story._id}/view`, undefined, friend.access_token)).data.viewers.length, 1);
    assert.equal((await call("GET", "/story/feed", undefined, friend.access_token)).data.length, 1);
    assert.equal((await call("DELETE", `/story/${story._id}`, undefined, friend.access_token)).status, 403);
    assert.equal((await call("DELETE", `/story/${story._id}`, undefined, owner.access_token)).status, 200);
});

test("files: reading never changes them, and only this app's files are served", async () => {
    const user = await newUser();
    const { data } = await call("PATCH", "/user/profile-cover-images", images(2), user.access_token);
    const [key] = data.profileCoverPictures;
    const stored = bucket.get(key);
    const res = await fetch(`${url}/uploads/${key}?download=true&fileName=my%20photo.png`);
    assert.equal(await res.text(), "image");
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.match(res.headers.get("content-disposition"), /^attachment; filename="my photo\.png"/);
    assert.equal(bucket.get(key), stored);
    bucket.set("Other/file.txt", { Body: "x" });
    assert.equal((await fetch(`${url}/uploads/Other/file.txt`)).status, 404);
    assert.equal((await fetch(`${url}/uploads/App/missing.png`)).status, 404);
    assert.equal((await fetch(`${url}/pre-signed/${key}`)).status, 401);
    assert.match((await call("GET", `/pre-signed/${key}`, undefined, user.access_token)).data.url, /X-Amz-Signature/);
    assert.equal((await call("PATCH", "/user/profile-cover-images", images(1, "a.html", "text/html"), user.access_token)).status, 400);
    const { data: link } = await call("PATCH", "/user/profile-image", { ContentType: "image/png", Originalname: "me.png" }, user.access_token);
    assert.equal(new URL(link.url).searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
});

test("chat: messages, first messages sent together, pages", async () => {
    const [one, two] = [await newUser(), await newUser()];
    const [a, b] = [await connect(one), await connect(two)];
    a.emit("sendMessage", { content: "hi", sendTo: two.id });
    b.emit("sendMessage", { content: "hello", sendTo: one.id });
    const received = await b.next("newMessage");
    assert.deepEqual([received.content, received.from._id], ["hi", one.id]);
    noSecrets(received);
    assert.doesNotMatch(JSON.stringify(received), /email|phone/);
    await a.next("newMessage");
    assert.equal(await ChatModel.countDocuments({ participants: one.id }), 1);

    for (const content of ["3", "4", "5"]) {
        a.events.length = 0;
        a.emit("sendMessage", { content, sendTo: two.id });
        await a.next("successMessage");
    }
    const page = async (number) => (await call("GET", `/user/${one.id}/chat?page=${number}&size=3`, undefined, two.access_token)).data.chat.messages.map(({ content }) => content);
    assert.deepEqual(await page(1), ["3", "4", "5"]);
    assert.deepEqual((await page(2)).sort(), ["hello", "hi"]);
    assert.deepEqual(await page(3), []);

    const { messages: [message], _id: chatId } = await ChatModel.findOne({ participants: one.id });
    assert.ok(message.createdAt);
    b.emit("reactMessage", { chatId, messageId: message._id });
    assert.equal((await a.next("newReaction")).from._id, two.id);
    b.emit("tagMessage", { chatId, messageId: message._id, taggedUserId: one.id });
    assert.equal((await a.next("newTag")).from._id, two.id);

    const form = images(1);
    form.append("sendTo", two.id);
    assert.equal((await call("POST", "/chat/attachments", form, one.access_token)).status, 200);
    await waitFor(() => b.events.some(({ data }) => data.attachments?.length === 1));
    a.close();
    b.close();
});

test("a bad socket event gets an error and the server stays up", async () => {
    const user = await newUser();
    const socket = await connect(user);
    for (const [name, payload] of [["sendMessage"], ["sendMessage", null], ["sendMessage", { content: "note", sendTo: user.id }], ["join_room", { roomId: { $ne: 1 } }], ["reactMessage", { chatId: "x", messageId: "y" }]]) {
        socket.events.length = 0;
        socket.emit(name, payload);
        assert.equal((await socket.next("custom_error")).statusCode, 400);
    }
    socket.close();
    await assert.rejects(connect({ access_token: "garbage" }), /Invalid or expired token/);
    assert.equal((await call("GET", "/")).status, 200);
});

test("groups: friends only, and strangers cannot read or listen", async () => {
    const [owner, friend, stranger] = [await newUser(), await newUser(), await newUser()];
    await befriend(owner, friend);
    assert.equal((await call("POST", "/chat/group", { group: "team", participantsIds: [stranger.id] }, owner.access_token)).status, 404);
    const form = new FormData();
    form.append("group", "team");
    form.append("participantsIds", friend.id);
    const { chat } = (await call("POST", "/chat/group", form, owner.access_token)).data;

    const [a, b, c] = [await connect(owner), await connect(friend), await connect(stranger)];
    b.emit("join_room", { roomId: chat.roomId });
    c.emit("join_room", { roomId: chat.roomId });
    assert.equal((await c.next("custom_error")).statusCode, 404);
    await waitFor(() => realtimeGateway.io.sockets.adapter.rooms.has(chat.roomId));
    a.emit("sendGroupMessage", { content: "welcome", groupId: chat._id });
    assert.equal((await b.next("newMessage")).content, "welcome");
    assert.equal((await call("GET", `/chat/group/${chat._id}`, undefined, friend.access_token)).data.chat.messages[0].createdBy._id, owner.id);
    assert.equal((await call("GET", `/chat/group/${chat._id}`, undefined, stranger.access_token)).status, 404);
    assert.ok(!c.events.some(({ name }) => name === "newMessage"));

    b.close();
    assert.equal((await a.next("offline_user")).userId, friend.id);
    const closed = new Promise((resolve) => a.on("disconnect", resolve));
    await call("POST", "/user/logout", undefined, owner.access_token);
    await closed;
    c.close();
});

test("notifications: admins send, only receivers read", async () => {
    const [admin, user, other] = [await newUser(1), await newUser(), await newUser()];
    const body = { title: "Hello", body: "text", recipients: [user.id] };
    assert.equal((await call("POST", "/notification", body, user.access_token)).status, 403);
    const { status, data } = await call("POST", "/notification", body, admin.access_token);
    assert.equal(status, 201);
    noSecrets(data);
    assert.equal((await call("PATCH", `/notification/${data._id}/read`, undefined, user.access_token)).data.readBy.length, 1);
    assert.equal((await call("GET", `/notification/${data._id}`, undefined, other.access_token)).status, 404);
    assert.equal((await call("PATCH", `/notification/${data._id}`, { title: "New" }, admin.access_token)).data.title, "New");
    assert.equal((await call("DELETE", `/notification/${data._id}`, undefined, admin.access_token)).status, 200);
    assert.equal((await call("PATCH", `/notification/${data._id}/restore`, undefined, admin.access_token)).status, 200);
    assert.equal((await call("GET", "/admin/dashboard", undefined, user.access_token)).status, 403);
    assert.ok((await call("GET", "/admin/dashboard", undefined, admin.access_token)).data.usersCount >= 3);
});

test("GraphQL: own profile, posts, comments and permissions", async () => {
    const user = await newUser();
    const post = await newPost(user);
    const token = user.access_token;
    const profile = await gql("{ profile { data { _id email phone friends { _id } } } dashboard { data { postsCount } } }", token);
    assert.deepEqual(profile.data.profile.data, { _id: user.id, email: user.email, phone: "01012345678", friends: [] });
    assert.equal(profile.data.dashboard.data.postsCount, 1);
    const comment = await gql(`mutation { createComment(postId: "${post._id}", content: "hi") { data { content createdBy { _id firstName } } } }`, token);
    assert.deepEqual(comment.data.createComment.data, { content: "hi", createdBy: { _id: user.id, firstName: "Test" } });
    const react = await gql(`mutation { reactOnPost(postId: "${post._id}", react: Like) { data { createdBy { _id email } reactions { type user { _id } } } } }`, token);
    assert.deepEqual(react.data.reactOnPost.data, { createdBy: { _id: user.id, email: null }, reactions: [{ type: "Like", user: { _id: user.id } }] });
    assert.equal((await gql("{ adminDashboard { message } }", token)).errors[0].message, "Not authorized account");
    assert.match((await gql("{ profile { data { password } } }", token)).errors[0].message, /Cannot query field "password"/);
    assert.equal((await gql("{ profile { message } }")).status, 401);
});
