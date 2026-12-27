// Run with mongosh against a replica set (transactions need one): use library

// Op 1: open a book page
db.books.findOne(
  { _id: ObjectId("66b200000000000000000001") },
  { title: 1, "authors.name": 1, subjects: 1, publishedYear: 1, copies: 1 }
);

// Op 2: check out a copy (atomic across four collections)
const memberId = ObjectId("66d400000000000000000001");
const loanId = new ObjectId();
const now = new Date();
const dueAt = new Date(now.getTime() + 14 * 86400000);
const session = db.getMongo().startSession();
const s = session.getDatabase(db.getName());
session.withTransaction(() => {
  const copy = s.copies.findOneAndUpdate(
    { barcode: "BC-000481",
      $or: [ { status: "available" }, { status: "on_hold", holdFor: memberId } ] },
    { $set: { status: "loaned" }, $unset: { holdFor: "" } },
    { returnDocument: "before" });
  if (!copy) throw new Error("Copy is not available");
  const member = s.members.findOneAndUpdate(
    { _id: memberId, status: "active", unpaidFinesKzt: { $lt: 5000 },
      "currentLoans.4": { $exists: false } },           // fewer than 5 loans
    { $push: { currentLoans: { loanId: loanId, copyId: copy._id,
        bookId: copy.bookId, title: copy.title, dueAt: dueAt } } });
  if (!member) throw new Error("Member may not borrow");
  s.loans.insertOne({ _id: loanId, schemaVersion: 1, copyId: copy._id,
    bookId: copy.bookId, bookTitle: copy.title, memberId: memberId,
    memberName: member.fullName, status: "active", borrowedAt: now,
    dueAt: dueAt, renewals: 0 });
  if (copy.status === "available") {
    s.books.updateOne({ _id: copy.bookId }, { $inc: { "copies.available": -1 } });
  } else {   // the copy was held for this member
    s.reservations.updateOne(
      { memberId: memberId, bookId: copy.bookId, status: "ready" },
      { $set: { status: "fulfilled" } });
    s.members.updateOne({ _id: memberId }, { $inc: { activeReservations: -1 } });
  }
}, { writeConcern: { w: "majority" } });

// Op 3: show a member's account
db.members.findOne(
  { cardNumber: "LIB-2024-00317" },
  { fullName: 1, currentLoans: 1, unpaidFinesKzt: 1, activeReservations: 1 }
);
