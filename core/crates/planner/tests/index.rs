mod common;

use common::pdf;
use mosaic_broker::escape;
use mosaic_broker::grants::Grants;
use mosaic_planner::index::{exclusions, path_beside, stats, Folder, Index, Results, State, Stats};
use mosaic_planner::scope::Refusal;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tempfile::TempDir;

/// A temp home with `docs` in it, and the ledger's folder outside it.
struct Fx {
    _tmp: TempDir,
    home: PathBuf,
    docs: PathBuf,
    ledger: PathBuf,
}

impl Fx {
    fn new() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        let (home, data) = (base.join("home"), base.join("data"));
        let docs = home.join("docs");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir(&data).unwrap();
        Fx {
            _tmp: tmp,
            home,
            docs,
            ledger: data.join("ledger.db"),
        }
    }
    fn write(&self, name: &str, body: impl AsRef<[u8]>) -> PathBuf {
        let p = self.docs.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, body).unwrap();
        p
    }
    fn grants(&self, roots: &[&Path]) -> Grants {
        let list: Vec<String> = roots.iter().map(|r| format!("{r:?}")).collect();
        let file = self.ledger.with_file_name("grants.toml");
        fs::write(&file, format!("[grants]\nread = [{}]\n", list.join(","))).unwrap();
        Grants::load(&file).unwrap()
    }
    fn all(&self) -> Grants {
        self.grants(&[self.home.parent().unwrap()])
    }
    fn index(&self) -> Index {
        Index::open(&path_beside(&self.ledger)).unwrap()
    }
    fn add(&self, index: &mut Index) -> Folder {
        index
            .add(&self.all(), &self.ledger, &self.home, &self.docs)
            .unwrap()
    }
    fn refresh(&self, index: &mut Index) -> Vec<Folder> {
        index.refresh(&self.all(), &self.ledger).unwrap()
    }
    fn search(&self, index: &mut Index, query: &str) -> Results {
        index.search(&self.all(), &self.ledger, query).unwrap()
    }
    /// Whether `word` is anywhere in the bytes of the index.
    fn stored(&self, word: &str) -> bool {
        let db = path_beside(&self.ledger);
        assert!(!db.with_file_name("index.db-journal").exists());
        let bytes = fs::read(db).unwrap();
        bytes.windows(word.len()).any(|w| w == word.as_bytes())
    }
}

#[test]
fn counts_files_and_skips_binary_and_large_ones() {
    let fx = Fx::new();
    fx.write("a.txt", "alpha");
    fx.write("sub/b.txt", "bravo");
    fx.write("bin", [0u8, 1, 2]);
    fx.write("big.txt", "x ".repeat(1 << 20));
    let mut index = fx.index();
    let folder = fx.add(&mut index);
    assert_eq!(folder.path, fx.docs);
    assert_eq!(folder.state, State::UpToDate);
    assert_eq!((folder.files, folder.skipped), (2, 2));
    assert!(fx.stored("alpha") && fx.stored("bravo"));
    // Unchanged files count the same, and adding twice changes nothing.
    assert_eq!(fx.add(&mut index), folder);
    assert_eq!(fx.refresh(&mut index), [folder]);
}

#[test]
fn a_folder_inside_another_is_counted_in_both() {
    let fx = Fx::new();
    fx.write("sub/a.txt", "alpha");
    let mut index = fx.index();
    fx.add(&mut index);
    let sub = fx.docs.join("sub");
    let inner = index.add(&fx.all(), &fx.ledger, &fx.home, &sub).unwrap();
    assert_eq!(inner.files, 1);
    assert!(fx.refresh(&mut index).iter().all(|f| f.files == 1));
    assert!(index.remove(&fx.docs).unwrap());
    assert_eq!(fx.refresh(&mut index)[0].files, 1);
    assert!(fx.stored("alpha"));
}

#[test]
fn excluded_and_linked_files_are_never_stored() {
    let fx = Fx::new();
    fx.write("a.txt", "alpha");
    fx.write(".env", "qenvword");
    fx.write("id_rsa", "qkeyword");
    fx.write("venv/x", "qvenvword");
    let outside = fx.home.join("outside.txt");
    fs::write(&outside, "qoutsideword").unwrap();
    symlink(&outside, fx.docs.join("link")).unwrap();
    fs::write(fx.home.join("other.txt"), "qhardword").unwrap();
    fs::hard_link(fx.home.join("other.txt"), fx.docs.join("hard")).unwrap();
    let folder = fx.add(&mut fx.index());
    assert_eq!((folder.files, folder.skipped), (1, 0));
    for word in [
        "qenvword",
        "qkeyword",
        "qvenvword",
        "qoutsideword",
        "qhardword",
    ] {
        assert!(!fx.stored(word), "{word}");
    }
}

#[test]
fn a_hard_link_or_venv_made_later_erases() {
    let fx = Fx::new();
    let a = fx.write("a.txt", "qhardword");
    fx.write("env/b.txt", "qvenvword");
    let mut index = fx.index();
    fx.add(&mut index);
    fs::hard_link(a, fx.home.join("other")).unwrap();
    fx.write("env/pyvenv.cfg", "");
    assert_eq!(fx.refresh(&mut index)[0].files, 0);
    assert!(!fx.stored("qhardword") && !fx.stored("qvenvword"));
}

#[test]
fn removed_excluded_deleted_and_changed_text_is_erased() {
    let fx = Fx::new();
    fx.write("keep.txt", "alpha");
    let gone = fx.write("gone.txt", "qgoneword");
    let changed = fx.write("changed.txt", "qoldword");
    fx.write("sub/x.txt", "qexcludedword");
    let mut index = fx.index();
    fx.add(&mut index);

    fs::remove_file(gone).unwrap();
    fs::write(changed, "qnewword and more").unwrap();
    fx.refresh(&mut index);
    assert!(!fx.stored("qgoneword") && !fx.stored("qoldword"));
    assert!(fx.stored("qnewword"));

    // Without a refresh.
    index.exclude(&fx.docs.join("sub")).unwrap();
    assert!(!fx.stored("qexcludedword"));
    assert_eq!(fx.refresh(&mut index)[0].files, 2);
    assert!(!fx.stored("qexcludedword"));

    assert!(index.remove(&fx.docs).unwrap());
    assert!(!index.remove(&fx.docs).unwrap());
    assert!(!fx.stored("alpha") && !fx.stored("qnewword"));
    assert!(fx.refresh(&mut index).is_empty());
}

/// Enough words for many index pages, whose first words are also kept as keys.
/// Every other file is deleted, so that such pages lose their first word and
/// keep others.
#[test]
fn a_large_index_keeps_no_part_of_erased_words() {
    let fx = Fx::new();
    let files: Vec<PathBuf> = (0..100)
        .map(|f| {
            let body: String = (0..900).map(|i| format!("qz{f:05}w{i:04} ")).collect();
            fx.write(&format!("{f}.txt"), body)
        })
        .collect();
    let mut index = fx.index();
    fx.add(&mut index);
    for path in files.iter().step_by(2) {
        fs::remove_file(path).unwrap();
    }
    fx.refresh(&mut index);
    let bytes = fs::read(path_beside(&fx.ledger)).unwrap();
    let found: HashSet<&[u8]> = bytes.windows(8).filter(|w| w.starts_with(b"qz")).collect();
    let left: Vec<usize> = (0..100)
        .step_by(2)
        .filter(|f| found.contains(format!("qz{f:05}w").as_bytes()))
        .collect();
    assert!(left.is_empty(), "{left:?}");
    assert!(found.contains(&b"qz00001w"[..]));
}

/// What a changed file costs: its words and their starts go, the rest stay.
#[test]
fn a_rewrite_among_many_files_leaves_nothing_of_the_old_text() {
    let fx = Fx::new();
    // The index stores a term without the start it shares with the one before,
    // so one word per file differs early: `m150qr150` is kept as `50qr150`.
    let body = |tag: &str, f: usize| -> String {
        let words: String = (0..100).map(|i| format!("{tag}{f:03}w{i:03} ")).collect();
        words + &format!("m{f:03}{tag}{f:03}")
    };
    let files: Vec<PathBuf> = (0..300)
        .map(|f| fx.write(&format!("{f}.txt"), body("qr", f)))
        .collect();
    let mut index = fx.index();
    fx.add(&mut index);
    fs::write(&files[150], body("qn", 150)).unwrap();
    fx.refresh(&mut index);
    let bytes = fs::read(path_beside(&fx.ledger)).unwrap();
    let holds = |word: &[u8]| bytes.windows(word.len()).any(|w| w == word);
    assert!(!holds(b"qr150") && !holds(b"50qr150"));
    assert!(holds(b"49qr149") && holds(b"50qn150"));
}

/// A long refresh holds the lock for minutes; `ask` and `index exclude` wait.
#[test]
fn another_writer_is_waited_for() {
    let fx = Fx::new();
    let db = path_beside(&fx.ledger);
    let mut index = fx.index();
    let other = rusqlite::Connection::open(&db).unwrap();
    other.execute_batch("BEGIN EXCLUSIVE").unwrap();
    std::thread::scope(|s| {
        let asked = s.spawn(|| exclusions(&db).map(|_| ()));
        let excluded = s.spawn(|| index.exclude(&fx.docs.join("x")).map(|_| ()));
        // Longer than the 5 s that rusqlite waits by default.
        std::thread::sleep(std::time::Duration::from_secs(7));
        other.execute_batch("COMMIT").unwrap();
        asked.join().unwrap().unwrap();
        excluded.join().unwrap().unwrap();
    });
}

#[test]
fn delete_keeps_exclusions_and_the_file_is_private() {
    let fx = Fx::new();
    let db = path_beside(&fx.ledger);
    assert_eq!(db, fx.ledger.with_file_name("index.db"));
    assert!(exclusions(&db).unwrap().is_empty());
    assert!(!db.exists());
    fx.write("a.txt", "qdeletedword");
    let mut index = fx.index();
    let mode = fs::metadata(&db).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    fx.add(&mut index);
    let kept = index.exclude(&fx.docs.join("private")).unwrap();
    index.delete().unwrap();
    assert!(!fx.stored("qdeletedword"));
    assert!(fx.refresh(&mut index).is_empty());
    assert_eq!(index.excluded().unwrap(), std::slice::from_ref(&kept));
    assert_eq!(exclusions(&db).unwrap(), [kept]);
}

#[test]
fn exclude_stores_the_resolved_path_and_include_takes_either() {
    let fx = Fx::new();
    let real = fx.write("real/a.txt", "qlinkword");
    let link = fx.home.join("alias");
    symlink(fx.docs.join("real"), &link).unwrap();
    let mut index = fx.index();
    fx.add(&mut index);
    for spelling in [&link, &fx.docs.join("real")] {
        assert_eq!(index.exclude(&link).unwrap(), fx.docs.join("real"));
        assert!(!fx.stored("qlinkword"));
        assert_eq!(fx.refresh(&mut index)[0].files, 0);
        assert!(index.include(spelling).unwrap());
        assert!(!index.include(spelling).unwrap());
        assert_eq!(fx.refresh(&mut index)[0].files, 1);
    }
    // One file, and a path that is not there yet.
    index.exclude(&real).unwrap();
    assert_eq!(fx.refresh(&mut index)[0].files, 0);
    let later = fx.docs.join("later");
    assert_eq!(index.exclude(&later).unwrap(), later);
    fx.write("later/b.txt", "qlaterword");
    fx.refresh(&mut index);
    assert!(!fx.stored("qlaterword"));
}

#[test]
fn a_rewrite_keeping_size_and_time_is_reread() {
    let fx = Fx::new();
    let a = fx.write("a.txt", "qfirstword");
    let time = fs::metadata(&a).unwrap().modified().unwrap();
    let mut index = fx.index();
    fx.add(&mut index);
    // ctime moves only once the clock has ticked.
    std::thread::sleep(std::time::Duration::from_millis(50));
    fs::write(&a, "qotherword").unwrap();
    let file = fs::File::options().write(true).open(&a).unwrap();
    file.set_times(fs::FileTimes::new().set_modified(time))
        .unwrap();
    fx.refresh(&mut index);
    assert!(fx.stored("qotherword") && !fx.stored("qfirstword"));
}

#[test]
fn rebuild_reads_everything_again() {
    let fx = Fx::new();
    fx.write("a.txt", "alpha");
    fx.write("bin", [0u8]);
    let mut index = fx.index();
    let folder = fx.add(&mut index);
    assert_eq!(index.rebuild(&fx.all(), &fx.ledger).unwrap(), [folder]);
    assert!(fx.stored("alpha"));
    let none = index.rebuild(&fx.grants(&[]), &fx.ledger).unwrap();
    assert_eq!(none[0].state, State::PermissionRequired);
    assert!(!fx.stored("alpha"));
}

#[test]
fn a_folder_that_cannot_be_read_is_reported_and_erased() {
    let fx = Fx::new();
    fx.write("a.txt", "qrevokedword");
    let mut index = fx.index();
    fx.add(&mut index);
    let folder = index
        .refresh(&fx.grants(&[]), &fx.ledger)
        .unwrap()
        .remove(0);
    assert_eq!(folder.state, State::PermissionRequired);
    assert_eq!((folder.files, folder.skipped), (0, 0));
    assert!(!fx.stored("qrevokedword"));

    assert_eq!(fx.refresh(&mut index)[0].files, 1);
    let moved = fx.home.join("moved");
    fs::rename(&fx.docs, &moved).unwrap();
    assert_eq!(fx.refresh(&mut index)[0].state, State::Unavailable);
    assert!(!fx.stored("qrevokedword"));
    // A link in its place is not followed.
    symlink(&moved, &fx.docs).unwrap();
    assert_eq!(fx.refresh(&mut index)[0].state, State::Unavailable);
    assert!(!fx.stored("qrevokedword"));
    fs::remove_file(&fx.docs).unwrap();
    assert!(index.remove(&fx.docs).unwrap());
}

#[test]
fn add_refuses_what_may_not_be_indexed() {
    let fx = Fx::new();
    let file = fx.write("a.txt", "x");
    fs::create_dir(fx.home.join(".ssh")).unwrap();
    let mut index = fx.index();
    let parent = fx.home.parent().unwrap().to_path_buf();
    let grants = fx.grants(&[Path::new("/")]);
    let ssh = fx.home.join(".ssh");
    for folder in [Path::new("/"), &fx.home, &parent, &ssh, &file] {
        let got = index.add(&grants, &fx.ledger, &fx.home, folder);
        assert!(got.is_err(), "{folder:?}");
    }
    let ungranted = index.add(&fx.grants(&[]), &fx.ledger, &fx.home, &fx.docs);
    assert!(ungranted.is_err());
    index.exclude(&fx.docs).unwrap();
    let excluded = index.add(&grants, &fx.ledger, &fx.home, &fx.docs);
    assert!(excluded.is_err());
    assert!(fx.refresh(&mut index).is_empty());
}

#[test]
fn a_path_not_there_yet_is_excluded_through_a_link() {
    let fx = Fx::new();
    let link = fx.home.join("alias");
    symlink(&fx.docs, &link).unwrap();
    let mut index = fx.index();
    fx.add(&mut index);
    let real = fx.docs.join("later/deeper");
    let spelled = link.join("later/deeper");
    for spelling in [&spelled, &real] {
        assert_eq!(index.exclude(&spelled).unwrap(), real);
        assert!(index.include(spelling).unwrap());
        assert!(!index.include(spelling).unwrap());
    }
    index.exclude(&spelled).unwrap();
    fx.write("later/deeper/a.txt", "qlaterword");
    fx.refresh(&mut index);
    assert!(!fx.stored("qlaterword"));
    // `..` after a missing name cannot be resolved, so it is refused.
    assert!(index.exclude(&link.join("nothing/../x")).is_err());
}

#[test]
fn what_cannot_be_looked_at_is_counted_as_skipped() {
    let fx = Fx::new();
    fx.write("sub/a.txt", "qsealedword");
    fx.write("sub/.env", "x");
    fx.write("sub/inner/b.txt", "x");
    let mut index = fx.index();
    fx.add(&mut index);
    let sub = fx.docs.join("sub");
    // Its names can be listed, but nothing in it reached.
    fs::set_permissions(&sub, fs::Permissions::from_mode(0o444)).unwrap();
    let folder = fx.refresh(&mut index).remove(0);
    fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(folder.state, State::UpToDate);
    assert_eq!((folder.files, folder.skipped), (0, 2));
    assert!(!fx.stored("qsealedword"));
}

/// The hit paths below `docs`, in order.
fn names(fx: &Fx, results: &Results) -> Vec<PathBuf> {
    let hits = results.hits.iter();
    hits.map(|h| h.path.strip_prefix(&fx.docs).unwrap().into())
        .collect()
}

#[test]
fn search_needs_all_words_and_shows_the_lines_holding_any() {
    let fx = Fx::new();
    fx.write(
        "a.txt",
        "Rent is due.\r\nnothing\nparent receipts\nthe RECEIPT, filed",
    );
    fx.write("b.txt", "rent only");
    let mut index = fx.index();
    fx.add(&mut index);
    let got = fx.search(&mut index, "Rent RECEIPT");
    assert_eq!(names(&fx, &got), [Path::new("a.txt")]);
    let lines = [(1, "Rent is due.".into()), (4, "the RECEIPT, filed".into())];
    assert_eq!(got.hits[0].lines, lines);
    assert!(!got.more);
    assert!(fx.search(&mut index, "rent missingword").hits.is_empty());
}

#[test]
fn query_text_is_never_fts_syntax() {
    let fx = Fx::new();
    fx.write("a.txt", "a b x rent");
    let mut index = fx.index();
    fx.add(&mut index);
    for query in ["NEAR(", "a:b", "-x", "\"rent*", "body:rent"] {
        let got = index.search(&fx.all(), &fx.ledger, query);
        assert!(got.is_ok(), "{query}: {:?}", got.err());
    }
    // Words, not operators: there is no "or" in the file.
    assert!(fx.search(&mut index, "rent OR").hits.is_empty());
    assert_eq!(fx.search(&mut index, "-x").hits.len(), 1);
    for query in ["", "\"", "*", " - "] {
        let got = index.search(&fx.all(), &fx.ledger, query);
        let error = got.err().unwrap().to_string();
        assert_eq!(error, "nothing to search for", "{query}");
    }
}

#[test]
fn search_stops_at_20_files_3_lines_and_500_characters() {
    let fx = Fx::new();
    let long = format!("rent {}", "é".repeat(600));
    fx.write("00.txt", [long.as_str(); 3].join("\n"));
    let mut index = fx.index();
    fx.add(&mut index);
    let got = fx.search(&mut index, "rent");
    assert_eq!(got.hits[0].lines.len(), 3);
    let shown = format!("rent {}\u{2026}", "é".repeat(495));
    assert_eq!(got.hits[0].lines[0].1, shown);
    assert!(got.more);
    // A fourth line is not shown, and that is said.
    fx.write("00.txt", "rent\n".repeat(4));
    fx.refresh(&mut index);
    let got = fx.search(&mut index, "rent");
    assert_eq!((got.hits[0].lines.len(), got.more), (3, true));

    for i in 0..20 {
        fx.write(&format!("{i:02}.txt"), "rent");
    }
    fx.refresh(&mut index);
    let got = fx.search(&mut index, "rent");
    assert_eq!((got.hits.len(), got.more), (20, false));
    for i in 20..25 {
        fx.write(&format!("{i}.txt"), "rent");
    }
    fx.refresh(&mut index);
    let got = fx.search(&mut index, "rent");
    assert_eq!((got.hits.len(), got.more), (20, true));
}

#[test]
fn a_match_past_500_characters_is_shown_and_the_cuts_are_marked() {
    let fx = Fx::new();
    // Lowercasing "İ" makes it longer, so offsets in a lowercased copy differ.
    let (before, after) = ("İ ".repeat(400), " é".repeat(400));
    fx.write("a.txt", format!("{before}Rent{after}"));
    fx.write("b.txt", format!("{before}lease"));
    let mut index = fx.index();
    fx.add(&mut index);
    for (word, side) in [("rent", true), ("lease", false)] {
        let got = fx.search(&mut index, word);
        let line = &got.hits[0].lines[0].1;
        assert!(line.to_lowercase().contains(word), "{line}");
        assert!(line.starts_with('\u{2026}'), "{line}");
        assert_eq!(line.ends_with('\u{2026}'), side, "{line}");
        assert_eq!(line.chars().count(), 501 + usize::from(side));
        assert!(got.more);
    }
}

#[test]
fn best_rank_comes_first_and_equal_ranks_go_by_path() {
    let fx = Fx::new();
    // Added out of path order, so that row order is not path order.
    let mut index = fx.index();
    fx.write("c.txt", "rent and other words");
    fx.add(&mut index);
    fx.write("a.txt", "rent and other words");
    fx.write("z.txt", "rent rent rent");
    fx.refresh(&mut index);
    let got = fx.search(&mut index, "rent");
    let order = ["z.txt", "a.txt", "c.txt"].map(PathBuf::from);
    assert_eq!(names(&fx, &got), order);
}

/// FTS5 splits these words at their vowel signs and finds the same letters.
#[test]
fn a_file_must_hold_every_word_as_a_whole_token() {
    let fx = Fx::new();
    for i in 0..21 {
        fx.write(&format!("{i:02}.txt"), "कोरिया");
    }
    fx.write("rent.txt", "किराया");
    let mut index = fx.index();
    fx.add(&mut index);
    let got = fx.search(&mut index, "किराया");
    assert_eq!(names(&fx, &got), [Path::new("rent.txt")]);
    assert!(!got.more);
    // Not the word asked for, but nothing is wrong with the file: it stays.
    assert_eq!(fx.search(&mut index, "कोरिया").hits.len(), 20);
}

#[test]
fn odd_file_names_are_returned_as_they_are() {
    let fx = Fx::new();
    let path = fx.docs.join(OsStr::from_bytes(b"a\nb\xff.txt"));
    fs::write(&path, "rent").unwrap();
    let mut index = fx.index();
    fx.add(&mut index);
    assert_eq!(fx.search(&mut index, "rent").hits[0].path, path);
}

/// What happens to the file after indexing, with no refresh in between.
#[test]
fn a_hit_that_no_longer_passes_is_dropped_and_erased() {
    type Change = fn(&Fx, &Path, &mut Index);
    let changes: [(&str, Change); 9] = [
        // Written past `Index::exclude`, which would erase the row itself.
        ("excluded", |fx, file, _| {
            let db = rusqlite::Connection::open(path_beside(&fx.ledger)).unwrap();
            let folder = file.parent().unwrap().as_os_str().as_bytes();
            db.execute("INSERT INTO excludes (path) VALUES (?1)", [folder])
                .unwrap();
        }),
        ("hard link", |fx, file, _| {
            fs::hard_link(file, fx.home.join("other")).unwrap();
        }),
        ("link", |fx, file, _| {
            fs::rename(file, fx.home.join("moved")).unwrap();
            symlink(fx.home.join("moved"), file).unwrap();
        }),
        ("linked folder", |fx, file, _| {
            let sub = file.parent().unwrap();
            fs::rename(sub, fx.home.join("moved")).unwrap();
            symlink(fx.home.join("moved"), sub).unwrap();
        }),
        ("venv", |fx, _, _| {
            fx.write("sub/pyvenv.cfg", "");
        }),
        ("changed", |_, file, _| {
            fs::write(file, "qsecretword, rewritten").unwrap();
        }),
        ("deleted", |_, file, _| fs::remove_file(file).unwrap()),
        ("folder a link", |fx, _, _| {
            fs::rename(&fx.docs, fx.home.join("moved")).unwrap();
            symlink(fx.home.join("moved"), &fx.docs).unwrap();
        }),
        ("revoked", |fx, _, _| {
            fx.grants(&[]);
        }),
    ];
    for (what, change) in changes {
        let fx = Fx::new();
        let file = fx.write("sub/a.txt", "qsecretword");
        let mut index = fx.index();
        fx.add(&mut index);
        let grants = fx.all();
        assert_eq!(fx.search(&mut index, "qsecretword").hits.len(), 1);
        change(&fx, &file, &mut index);
        let grants = match what {
            "revoked" => fx.grants(&[]),
            _ => grants,
        };
        let got = index.search(&grants, &fx.ledger, "qsecretword").unwrap();
        assert!(got.hits.is_empty() && !got.more, "{what}");
        assert!(!fx.stored("qsecretword"), "{what}");
    }
}

#[test]
fn read_gives_the_current_text_and_the_absolute_source() {
    let fx = Fx::new();
    let file = fx.write("sub/a\nb.txt", "old");
    let mut index = fx.index();
    fx.add(&mut index);
    fs::write(&file, "new text").unwrap();
    let got = index.read(&fx.all(), &fx.ledger, &file).unwrap();
    assert_eq!(got.content, "new text");
    assert_eq!(got.sources, [escape(file.as_os_str().as_bytes())]);
    let outside = fx.home.join("out.txt");
    fs::write(&outside, "out").unwrap();
    for path in [outside, fx.docs.join("../out.txt")] {
        let got = index.read(&fx.all(), &fx.ledger, &path);
        assert!(matches!(got, Err(Refusal::Outside)), "{path:?}");
    }
}

#[test]
fn read_refuses_what_may_no_longer_be_read() {
    type Change = fn(&Fx, &Path, &mut Index);
    let changes: [(&str, Change); 6] = [
        ("excluded", |_, file, index| {
            index.exclude(file).unwrap();
        }),
        ("revoked", |fx, _, _| {
            fx.grants(&[]);
        }),
        ("removed", |fx, _, index| {
            assert!(index.remove(&fx.docs).unwrap());
        }),
        ("link", |fx, file, _| {
            fs::rename(file, fx.home.join("moved")).unwrap();
            symlink(fx.home.join("moved"), file).unwrap();
        }),
        ("link inside", |fx, file, _| {
            fs::rename(file, fx.docs.join("moved")).unwrap();
            symlink(fx.docs.join("moved"), file).unwrap();
        }),
        ("hard link", |fx, file, _| {
            fs::hard_link(file, fx.home.join("other")).unwrap();
        }),
    ];
    for (what, change) in changes {
        let fx = Fx::new();
        let file = fx.write("a.txt", "qsecretword");
        let mut index = fx.index();
        fx.add(&mut index);
        let grants = fx.all();
        assert!(index.read(&grants, &fx.ledger, &file).is_ok());
        change(&fx, &file, &mut index);
        let grants = match what {
            "revoked" => fx.grants(&[]),
            _ => grants,
        };
        // An error holds no content and no source.
        let got = index.read(&grants, &fx.ledger, &file);
        let error = got.err().unwrap_or_else(|| panic!("{what}: read"));
        assert!(
            !format!("{error} {error:?}").contains("qsecretword"),
            "{what}"
        );
    }
}

#[test]
fn also_excluded_paths_are_kept_out_for_this_handle_only() {
    let fx = Fx::new();
    let file = fx.write("a.txt", "qsecretword");
    let mut index = fx.index();
    fx.add(&mut index);
    let mut other = fx.index();
    other.also_exclude(vec![file.clone()]);
    assert!(fx.search(&mut other, "qsecretword").hits.is_empty());
    assert!(other.read(&fx.all(), &fx.ledger, &file).is_err());
    fx.refresh(&mut other);
    assert!(!fx.stored("qsecretword"));
    assert!(other.excluded().unwrap().is_empty());
    fx.refresh(&mut index);
    assert!(fx.stored("qsecretword"));
}

#[test]
fn a_word_in_a_pdf_is_found_and_read() {
    let fx = Fx::new();
    let file = fx.write("lease.bin", pdf(&["first page", "qpdfword here"]));
    fx.write("scan.pdf", pdf(&[""]));
    let mut index = fx.index();
    let folder = fx.add(&mut index);
    assert_eq!((folder.files, folder.skipped), (1, 1));
    assert_eq!(folder.no_pdftotext, 0);
    let got = fx.search(&mut index, "qpdfword");
    assert_eq!(names(&fx, &got), [Path::new("lease.bin")]);
    assert_eq!(got.hits[0].lines[0].1, "qpdfword here");
    let read = index.read(&fx.all(), &fx.ledger, &file).unwrap();
    assert!(read.content.contains("qpdfword here"), "{}", read.content);
}

#[test]
fn a_pdf_hit_that_no_longer_passes_is_dropped_and_erased() {
    for what in ["revoked", "hard link"] {
        let fx = Fx::new();
        let file = fx.write("a.pdf", pdf(&["qpdfword"]));
        let mut index = fx.index();
        fx.add(&mut index);
        assert_eq!(fx.search(&mut index, "qpdfword").hits.len(), 1);
        let grants = match what {
            "revoked" => fx.grants(&[]),
            _ => {
                fs::hard_link(file, fx.home.join("other")).unwrap();
                fx.all()
            }
        };
        let got = index.search(&grants, &fx.ledger, "qpdfword").unwrap();
        assert!(got.hits.is_empty(), "{what}");
        assert!(!fx.stored("qpdfword"), "{what}");
    }
}

/// 4a stored a PDF in plain ASCII as its raw bytes.
#[test]
fn an_old_index_is_emptied_once() {
    // Version 1 may hold `.envrc` text.
    for version in [0, 1] {
        let fx = Fx::new();
        let raw = pdf(&["qpdfword"]);
        fx.write("a.pdf", &raw);
        let mut index = fx.index();
        fx.add(&mut index);
        let excluded = index.exclude(&fx.docs.join("private")).unwrap();
        drop(index);
        let db = rusqlite::Connection::open(path_beside(&fx.ledger)).unwrap();
        db.execute(
            "UPDATE docs SET body = ?1",
            [String::from_utf8(raw).unwrap()],
        )
        .unwrap();
        db.execute_batch(&format!("PRAGMA user_version = {version}"))
            .unwrap();
        drop(db);
        assert!(fx.stored("/Catalog"));

        let mut index = fx.index();
        assert!(!fx.stored("/Catalog") && !fx.stored("qpdfword"));
        assert_eq!(index.excluded().unwrap(), [excluded]);
        let folders = fx.refresh(&mut index);
        assert_eq!(
            (folders[0].path.as_path(), folders[0].files),
            (fx.docs.as_path(), 1)
        );
        assert!(!fx.stored("/Catalog"));

        // Only once.
        drop(index);
        fx.index();
        assert!(fx.stored("qpdfword"));
    }
}

#[test]
fn pdfs_over_the_time_budget_are_erased_and_read_next_time() {
    let fx = Fx::new();
    let file = fx.write("a.pdf", pdf(&["qoldword"]));
    let mut index = fx.index();
    fx.add(&mut index);
    assert!(fx.stored("qoldword"));
    fs::write(&file, pdf(&["first", "qnewword"])).unwrap();
    index.set_pdf_budget(Duration::ZERO);
    let f = fx.refresh(&mut index).remove(0);
    assert_eq!(
        (f.files, f.skipped, f.no_pdftotext, f.not_read),
        (0, 1, 0, 1)
    );
    assert!(!fx.stored("qoldword") && !fx.stored("qnewword"));
    index.set_pdf_budget(Duration::from_secs(60));
    let f = fx.refresh(&mut index).remove(0);
    assert_eq!((f.files, f.skipped, f.not_read), (1, 0, 0));
    assert!(fx.stored("qnewword"));
}

/// The first PDF spends it all, so the other folder's waits.
#[test]
fn the_pdf_time_budget_is_shared_by_all_folders() {
    let fx = Fx::new();
    let other = fx.home.join("more");
    fs::create_dir(&other).unwrap();
    let mut index = fx.index();
    fx.add(&mut index);
    index.add(&fx.all(), &fx.ledger, &fx.home, &other).unwrap();
    fx.write("a.pdf", pdf(&["alpha"]));
    fs::write(other.join("b.pdf"), pdf(&["bravo"])).unwrap();
    index.set_pdf_budget(Duration::from_nanos(1));
    let folders = fx.refresh(&mut index);
    assert_eq!(folders.iter().map(|f| f.files).sum::<usize>(), 1);
    assert_eq!(folders.iter().map(|f| f.not_read).sum::<usize>(), 1);
}

#[test]
fn an_excluded_pdf_is_never_extracted_or_stored() {
    let fx = Fx::new();
    fx.write("private/a.pdf", pdf(&["qprivateword"]));
    fx.write(".env", pdf(&["qenvword"]));
    let mut index = fx.index();
    index.exclude(&fx.docs.join("private")).unwrap();
    // With no time, any PDF that got as far as extraction is counted as not read.
    index.set_pdf_budget(Duration::ZERO);
    let f = fx.add(&mut index);
    assert_eq!((f.files, f.skipped, f.not_read), (0, 0, 0));
    index.set_pdf_budget(Duration::from_secs(60));
    fx.refresh(&mut index);
    assert!(!fx.stored("qprivateword") && !fx.stored("qenvword"));
}

#[test]
fn partial_matches_put_more_words_first() {
    let fx = Fx::new();
    // The better bm25 hit for "rent", but it holds one word only.
    let one = fx.write("a.txt", "rent rent rent\n");
    let two = fx.write(
        "b.txt",
        "rent is due, among many other unrelated words here\n",
    );
    fx.write("c.txt", "nothing\n");
    let mut index = fx.index();
    fx.add(&mut index);
    let query = "rent due date zebra date";
    assert!(fx.search(&mut index, query).hits.is_empty());
    let got = index
        .search_or_partial(&fx.all(), &fx.ledger, query)
        .unwrap();
    let paths: Vec<&PathBuf> = got.hits.iter().map(|h| &h.path).collect();
    assert_eq!(paths, [&two, &one]);
    assert_eq!(got.missing, Some(vec!["date".into(), "zebra".into()]));
    let got = index.search_or_partial(&fx.all(), &fx.ledger, "zebra date");
    assert_eq!(got.unwrap(), Results::default());
}

#[test]
fn partial_matches_are_not_used_when_a_file_holds_every_word() {
    let fx = Fx::new();
    fx.write("a.txt", "rent\n");
    fx.write("b.txt", "rent due\n");
    let mut index = fx.index();
    fx.add(&mut index);
    let strict = fx.search(&mut index, "rent due");
    assert_eq!((strict.hits.len(), &strict.missing), (1, &None));
    let got = index.search_or_partial(&fx.all(), &fx.ledger, "rent due");
    assert_eq!(got.unwrap(), strict);
    let got = index.search_or_partial(&fx.all(), &fx.ledger, "\"");
    assert!(got.is_err());
}

#[test]
fn partial_matches_hold_no_excluded_or_revoked_file() {
    let fx = Fx::new();
    let open = fx.write("open/a.txt", "rent\n");
    fx.write("hidden/b.txt", "rent qsecretword\n");
    let mut index = fx.index();
    fx.add(&mut index);
    let query = "rent qsecretword zebra";
    index.also_exclude(vec![fx.docs.join("hidden")]);
    let got = index
        .search_or_partial(&fx.all(), &fx.ledger, query)
        .unwrap();
    assert_eq!(got.hits.len(), 1);
    assert_eq!(got.hits[0].path, open);
    assert!(!fx.stored("qsecretword"));

    let grants = fx.grants(&[]);
    let got = index.search_or_partial(&grants, &fx.ledger, query).unwrap();
    assert_eq!(got, Results::default());
}

#[test]
fn partial_matches_stop_at_20_files_and_say_so() {
    let fx = Fx::new();
    for i in 0..21 {
        fx.write(&format!("{i}.txt"), "rent\n");
    }
    let mut index = fx.index();
    fx.add(&mut index);
    let got = index.search_or_partial(&fx.all(), &fx.ledger, "rent zebra");
    let got = got.unwrap();
    assert_eq!((got.hits.len(), got.more), (20, true));
}

#[test]
fn stats_counts_without_changing_the_file() {
    let fx = Fx::new();
    let db = path_beside(&fx.ledger);
    assert_eq!(stats(&db).unwrap(), None);
    assert!(!db.exists());
    fx.write("a.txt", "rent\n");
    // Skipped, so not counted.
    fx.write("b.bin", [0u8, 1, 2]);
    fx.add(&mut fx.index());
    fx.write("c.txt", "not yet indexed\n");
    let before = fs::read(&db).unwrap();
    let got = stats(&db).unwrap();
    assert_eq!(
        got,
        Some(Stats {
            excluded: 0,
            folders: 1,
            files: 1
        })
    );
    assert!(fs::read(&db).unwrap() == before);
}
