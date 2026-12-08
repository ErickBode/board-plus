#[cfg(test)]
mod compatibility {
    use super::super::*;
    #[test]
    fn concurrent_cache_writes_have_unique_temporary_files() {
        let timestamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let directory=std::env::temp_dir().join(format!("board-write-{}-{timestamp}",std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let path=directory.join("snapshot.bin");
        let threads:Vec<_>=(0..8).map(|value|{
            let path=path.clone();
            std::thread::spawn(move||atomic_write(&path,&vec![value;8192]).unwrap())
        }).collect();
        for thread in threads {thread.join().unwrap();}
        let bytes=std::fs::read(path).unwrap();
        assert_eq!(bytes.len(),8192);
        assert!(bytes.iter().all(|value|*value==bytes[0]));
        assert_eq!(std::fs::read_dir(directory).unwrap().count(),1);
    }
    #[test]
    /// Sample boards in `fixtures/` (made in the app) and the welcome board.
    fn existing_boards_roundtrip_without_losing_any_fields() {
        let root=Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut count=0;
        let files=std::fs::read_dir(root.join("fixtures")).unwrap().flatten().map(|e|e.path()).chain([root.join("assets/Welcome.board")]);
        for path in files {
            if path.extension().is_none_or(|x|x!="board"){continue;}
            let bytes=std::fs::read(&path).unwrap();
            let mut raw:Value=serde_json::from_slice(&bytes).unwrap();
            let _:Board=serde_json::from_value(raw.clone()).unwrap();
            let out:Value=serde_json::from_str(&lossless_text(&raw).unwrap()).unwrap();
            folders::normalize(&mut raw);
            assert_eq!(raw,out,"{}",path.display());count+=1;
        }
        assert!(count>=2);
    }
    #[test]
    fn unknown_fields_survive_at_every_depth() {
        let raw=json!({"schemaVersion":1,"folder":null,"future":{"a":3},"elements":[{"id":"a","newField":[1,2],"customData":{"mdProps":{"zoom":0.7}}}]});
        assert_eq!(raw,serde_json::from_str::<Value>(&lossless_text(&raw).unwrap()).unwrap());
    }
    #[test]
    fn vault_is_read_only_even_through_aliases_and_parent_components() {
        let root=std::env::temp_dir().join(format!("board-migration-{}",std::process::id()));
        let vault=root.join("vault");std::fs::create_dir_all(&vault).unwrap();
        assert!(writable(&vault.join("new.board"),&vault).is_err());
        assert!(writable(&vault.join("../vault/new.board"),&vault).is_err());
        assert!(writable(&root.join("boards/new.board"),&vault).is_ok());
        std::fs::remove_dir(&vault).unwrap();std::fs::remove_dir(&root).unwrap();
    }
    #[test]
    fn persisted_note_destination_is_authoritative_even_when_missing() {
        let mut vault=obsidian::Vault::new("missing-vault");
        let mut element=Element::new("note",model::ElementKind::Embeddable,0.0,0.0,100.0,100.0);
        element.link=Some("[[Other#Wrong]]".into());
        element.link_target=Some(model::LinkTarget{kind:"note".into(),target:"Notes/Missing.md".into(),anchor:Some("Right".into())});
        assert_eq!(note_destination(&element,&mut vault,Some("Other campaign")).unwrap(),("Notes/Missing.md".into(),Some("Right".into())));
    }

    #[test]
    fn import_is_detached_and_repeating_it_preserves_the_previous_board() {
        let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let root=std::env::temp_dir().join(format!("board-detached-import-{}-{stamp}",std::process::id()));
        let vault_dir=root.join("vault");let boards=root.join("boards");
        std::fs::create_dir_all(vault_dir.join("Campaigns/Test")).unwrap();
        std::fs::create_dir_all(&boards).unwrap();
        let rel="Campaigns/Test/Drawing.md".to_string();
        let drawing=json!({"elements":[
            {"id":"note","type":"embeddable","x":0,"y":0,"width":100,"height":100,"link":"[[Note#Section]]","customData":{"mdProps":{"zoom":0.7}}},
            {"id":"board-link","type":"rectangle","link":"[[Drawing]]"}
        ]});
        let markdown=format!("---\nexcalidraw-plugin: parsed\n---\n```json\n{drawing}\n```\n");
        let source=vault_dir.join(&rel);std::fs::write(&source,&markdown).unwrap();
        std::fs::write(vault_dir.join("Campaigns/Test/Note.md"),"# Section\nContent").unwrap();
        let mut vault=obsidian::Vault::new(&vault_dir);
        let plan=io::library::plan_names(&[rel.clone()],&boards,&[]);
        let targets=io::library::import_targets(&plan,&[]);
        assert!(io::library::import_one(&mut vault,&plan[0],&targets).result.is_ok());
        let original=std::fs::read(&plan[0].target).unwrap();
        let raw:Value=serde_json::from_slice(&original).unwrap();assert!(raw.get("source").is_none());
        let board:Board=serde_json::from_slice(&original).unwrap();
        assert_eq!(board.elements[0].link_target.as_ref().unwrap().target,"Campaigns/Test/Note.md");
        assert_eq!(board.elements[0].link_target.as_ref().unwrap().anchor.as_deref(),Some("Section"));
        assert_eq!(board.elements[0].custom_data,Some(json!({"mdProps":{"zoom":0.7}})));
        assert_eq!(board.elements[1].link_target.as_ref().unwrap().target,"Drawing.board");
        let existing=io::library::catalog(&boards);
        let second=io::library::plan_names(&[rel],&boards,&existing);
        assert_ne!(plan[0].target,second[0].target);
        let targets=io::library::import_targets(&second,&existing);
        assert!(io::library::import_one(&mut vault,&second[0],&targets).result.is_ok());
        assert_eq!(std::fs::read(&plan[0].target).unwrap(),original);
        assert_eq!(std::fs::read_to_string(source).unwrap(),markdown);
        std::fs::remove_dir_all(root).unwrap();
    }
}
